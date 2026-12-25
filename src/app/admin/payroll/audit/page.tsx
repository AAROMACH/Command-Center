'use client';
import { Suspense } from 'react';
import { useRecordLink } from '@/hooks/use-record-link';
import { logDisplayStatus, pickPrimaryLog, staffBankLogForWeek } from '@/lib/weekly-log-core';
import { useSessionState } from '@/hooks/use-session-state';
import { onSharedSnapshot } from '@/lib/shared-snapshot';
import { statusTone, TONE_BADGE, TONE_TEXT } from '@/lib/status-styles';
import { emptyBreakdown, PAY_KIND_TEXT, presentKinds } from '@/lib/pay-kinds';
import { PayKindLegend, WeeklyPayBreakdown } from '@/components/pay-kind-legend';

import { useState, useMemo, useEffect } from 'react';
import { usePaged, ListPager, PAGE_SIZES_LARGE, PAGE_SIZES_SMALL } from '@/components/list-pager';
import { db, auth } from '@/lib/firebase';
import { NotificationService } from '@/lib/notification-service';
import { collection, onSnapshot, addDoc, doc, updateDoc, deleteDoc, query, where, runTransaction } from 'firebase/firestore';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogHeader,
    AlertDialogFooter,
    AlertDialogTitle,
    AlertDialogDescription,
    AlertDialogAction,
    AlertDialogCancel,
} from '@/components/ui/alert-dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ProjectTimesheets } from './components/project-timesheets';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ArrowLeft, Receipt, Search, ChevronDown, ChevronRight, DollarSign, CheckCircle, Clock, X, Download, Plus, SlidersHorizontal, MergeIcon, AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { format, parseISO, isWithinInterval } from 'date-fns';
import type { Technician, WeeklyLog, WeeklyLogItem, WorkOrder, FinancialRecord, PayrollDispute } from '@/lib/types';
import { displayDate } from '@/lib/display-date';
import { getSubroles, isClient, isSuperAdmin } from '@/lib/permissions';
import { mergeJobs, parseLocalDate } from '@/lib/jobs';
import { effectiveJobPay, computeWeeklyLogSettlement, computeWeeklyLogPay, type WeeklyLogPay } from '@/lib/payroll';
import { PayCorrectionCalculator, type PayCorrection } from '@/components/pay-correction-calculator';
import { downloadPaystub } from '@/lib/paystub';
import { auditEvent } from '@/lib/audit';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/auth-context';
import { PAYOUT_LABEL, adjustmentForText, createPayAdjustment, jobLabelFor, payoutStatus, findStaleLogAdjustments, removeStaleLogAdjustments } from '@/lib/pay-adjustments';
import { PAYOUT_BADGE, PayrollAdjustmentDialog } from '@/components/payroll-adjustment-dialog';
import { HeldJobsPanel } from '@/components/held-jobs-panel';
import { heldJobs } from '@/lib/pay-holds';
import { StaffPayPanel } from '@/components/staff-pay-panel';
import { staffBankPaidByLog, type StaffPayPlan, type StaffPayEntry } from '@/lib/staff-pay';
import { WagesButton } from '@/components/wages-dialog';
import { PayrollReviewDialog } from '@/app/admin/financials/components/payroll-review-dialog';
import { JobDetailDialog } from '@/components/job-detail-dialog';
import { displayWorkOrderNumber } from '@/lib/work-order-identity';
import { useRouter, useSearchParams } from 'next/navigation';
import { PageHeader } from '@/components/page-header';
import { EmptyState } from '@/components/empty-state';
import { SearchField } from '@/components/search-field';

const DAY_MS = 24 * 60 * 60 * 1000;

/** weekOf ('MM-dd-yyyy', also tolerates 'yyyy-MM-dd') → local-midnight ms, or null. */
function weekOfTime(weekOf: string | undefined): number | null {
    const parts = (weekOf || '').split(/[-/]/).map(Number);
    if (parts.length !== 3 || parts.some(n => !n)) return null;
    const [a, b, c] = parts;
    const d = String(a).length === 4 ? new Date(a, b - 1, c) : new Date(c, a - 1, b);
    return isNaN(d.getTime()) ? null : d.getTime();
}

/** <input type="date"> value ('yyyy-MM-dd') → local-midnight ms. */
function inputDateTime(v: string): number {
    const [y, m, d] = v.split('-').map(Number);
    return new Date(y, m - 1, d).getTime();
}

/** Newest week first — by real date, not the 'MM-dd-yyyy' string (which sorts by month before year). */
function byWeekDesc(a: WeeklyLog, b: WeeklyLog): number {
    return (weekOfTime(b.weekOf) ?? 0) - (weekOfTime(a.weekOf) ?? 0);
}

// An ignored alert belongs to this exact set of logs and their payable
// entries. A new log, job, reimbursement, or status change shows it again.
function duplicateGroupSignature(group: WeeklyLog[]): string {
    return JSON.stringify([...group].sort((a, b) => a.id.localeCompare(b.id)).map(log => ({
        id: log.id,
        status: log.status,
        items: (log.items || []).map(item => [item.id, item.workOrderId, item.jobPay, item.confirmationStatus, item.isAdminReviewed]),
        reimbursements: (log.reimbursements || []).map(r => [r.id, r.amount, r.status]),
        reports: (log.missingAssignmentReports || []).map(r => [r.id, r.pay, r.finalPay, !!r.isAudited]),
        totalPayout: log.totalPayout,
    })));
}

export default function PayrollAuditPage() {
    return <Suspense fallback={null}><PayrollAuditPageContent /></Suspense>;
}

const AUDIT_TABS = ['weekly', 'projects', 'history', 'staff', 'corrections'];
const DISPUTE_REASON: Record<PayrollDispute['reason'], string> = { incorrect_pay: 'Incorrect pay', missing_reimbursement: 'Missing reimbursement', missing_job: 'Missing job' };

function PayrollAuditPageContent() {
    const router = useRouter();
    // ?tab= from an alert or the dashboard. "adjustments" is the old name.
    const tabParam = useSearchParams().get('tab');
    const [auditTab, setAuditTab] = useState('weekly');
    useEffect(() => {
        const want = tabParam === 'adjustments' ? 'corrections' : tabParam;
        if (want && AUDIT_TABS.includes(want)) setAuditTab(want);
    }, [tabParam]);
    const [reviewTab, setReviewTab] = useState<'post-approval' | undefined>();
    const [openDisputes, setOpenDisputes] = useState<PayrollDispute[]>([]);
    const [technicians, setTechnicians] = useState<Technician[]>([]);
    const [weeklyLogs, setWeeklyLogs] = useState<WeeklyLog[]>([]);
    const [logsReady, setLogsReady] = useState(false);
    const [staffPayPlans, setStaffPayPlans] = useState<StaffPayPlan[]>([]);
    const [staffPayEntries, setStaffPayEntries] = useState<StaffPayEntry[]>([]);
    // Weekly tab: one technician (or all), picked from an A–Z list.
    const [techFilter, setTechFilter] = useSessionState<string>('admin/payroll/audit:techFilter', 'all');
    const [techQuery, setTechQuery] = useState('');
    // Paystub history: by technician, or everyone for one week.
    const [historyView, setHistoryView] = useState<'tech' | 'week'>('tech');
    const [historyTech, setHistoryTech] = useState<string>('');
    const [historyWeek, setHistoryWeek] = useState<string>('');
    const [statusFilter, setStatusFilter] = useSessionState<string>('admin/payroll/audit:statusFilter', 'all');
    const [dateFrom, setDateFrom] = useState('');
    const [dateTo, setDateTo] = useState('');
    const [expandedLogs, setExpandedLogs] = useState<Set<string>>(new Set());
    const [adjustments, setAdjustments] = useState<any[]>([]);
    const [adjustDialogOpen, setAdjustDialogOpen] = useState(false);
    const [editingAdj, setEditingAdj] = useState<any | null>(null);
    // Reviewed disputes leave the alert list after their first review.
    const [adjustForm, setAdjustForm] = useState({ techId: '', jobKey: '', amount: '', reason: '' });
    // Linked to a job: the pay correction calculator decides the amount.
    const [adjCalc, setAdjCalc] = useState<PayCorrection | null>(null);
    const [adjustSaving, setAdjustSaving] = useState(false);
    // Post-approval disputes techs file against a log/job after it's left
    // Draft — surfaced under Adjustments so they're visible without opening
    // each log's own review dialog. See payroll-review-dialog.tsx's
    // "Post-Approval Disputes" tab for the per-log view of the same data.
    const { hasPermission } = useAuth();
    const [adjSearch, setAdjSearch] = useState('');
    // Weekly-log audit review (moved here from the Accounting page).
    const [reviewLog, setReviewLog] = useState<WeeklyLog | null>(null);
    const staffBankLogId = useMemo(() => {
        return reviewLog ? staffBankLogForWeek(weeklyLogs, reviewLog)?.id ?? null : null;
    }, [reviewLog, weeklyLogs]);
    const [reviewOpen, setReviewOpen] = useState(false);
    const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
    const [assignments, setAssignments] = useState<WorkOrder[]>([]);
    const missions = useMemo(() => mergeJobs(workOrders, assignments), [workOrders, assignments]);
    const jobsById = useMemo(() => new Map(missions.map(m => [m.id, m])), [missions]);
    const [cleaning, setCleaning] = useState(false);
    const cleanDuplicateAdjustments = async () => {
        setCleaning(true);
        try {
            const found = await findStaleLogAdjustments();
            const total = found.reduce((s, c) => s + c.remove.length, 0);
            if (!total) { toast({ title: "No duplicates", description: "Every adjustment on a log matches the adjustments list." }); return; }
            const lines = found.map(c => `\u2022 ${technicians.find(t => t.id === c.techId)?.name || c.techId}, week of ${c.weekOf}${c.paid ? " (paid)" : ""}: remove ${c.remove.map(a => `${a.amount >= 0 ? "+" : "-"}\$${Math.abs(a.amount).toFixed(2)}`).join(", ")}`).join("\n");
            if (!window.confirm(`Remove ${total} leftover adjustment copies from logs?\n\n${lines}\n\nOnly copies that aren't in the adjustments list (or belong to another week) are removed. Open logs are re-totaled; paid logs keep the total that was paid.`)) return;
            const n = await removeStaleLogAdjustments(found, jobsById);
            toast({ title: "Duplicates removed", description: `Removed ${n} leftover adjustment${n === 1 ? "" : "s"} from logs.` });
        } catch (e) {
            toast({ title: "Couldn't clean up", description: e instanceof Error ? e.message : String(e), variant: "destructive" });
        } finally { setCleaning(false); }
    };
    // Memoize job settlement and recorded Staff bank independently so live
    // payment updates don't recompute job pay.
    const payByLogId = useMemo(() => {
        const map = new Map<string, WeeklyLogPay>();
        weeklyLogs.forEach(log => map.set(log.id, computeWeeklyLogPay(log, jobsById)));
        return map;
    }, [weeklyLogs, jobsById]);
    // Work pay + reimbursements, split for display.
    const payOf = (log: WeeklyLog) => payByLogId.get(log.id) ?? computeWeeklyLogPay(log, jobsById);
    const settlementOf = (log: WeeklyLog) => payOf(log).total;
    const staffPaidByLog = useMemo(
        () => staffBankPaidByLog(weeklyLogs, staffPayPlans, staffPayEntries),
        [weeklyLogs, staffPayPlans, staffPayEntries],
    );
    const staffPaidOf = (log: WeeklyLog) => staffPaidByLog.get(log.id) ?? 0;
    const weeklyTotalOf = (log: WeeklyLog) => settlementOf(log) + staffPaidOf(log);
    /** Pay categories used in the legend for the visible logs. */
    const breakdownOf = (log: WeeklyLog) => {
        const p = payOf(log);
        return { ...emptyBreakdown(), job: p.jobPay, reimbursement: p.reimbursementPay, adjustment: p.adjustmentPay, staff: staffPaidOf(log) };
    };
    const [currentUserId, setCurrentUserId] = useState<string | null>(null);
    const [mergingKey, setMergingKey] = useState<string | null>(null);
    const [deletingLogId, setDeletingLogId] = useState<string | null>(null);
    const [logToDelete, setLogToDelete] = useState<{ log: WeeklyLog; primary: WeeklyLog } | null>(null);
    const [approvedMergeGroup, setApprovedMergeGroup] = useState<WeeklyLog[] | null>(null);
    const [ignoreGroup, setIgnoreGroup] = useState<WeeklyLog[] | null>(null);
    const [ignoringKey, setIgnoringKey] = useState<string | null>(null);
    const [deleteSelectionKey, setDeleteSelectionKey] = useState<string | null>(null);
    const { toast } = useToast();

    useEffect(() => {
        setCurrentUserId(typeof window !== 'undefined' ? sessionStorage.getItem('currentUserId') : null);
    }, []);
    const currentUser = technicians.find(t => t.id === currentUserId) || null;

    useEffect(() => {
        const unsubT = onSharedSnapshot('users', snap => {
            setTechnicians(snap.docs.map(d => ({ ...d.data(), id: d.id } as Technician)));
        });
        const unsubL = onSharedSnapshot('weeklyLogs', snap => {
            setWeeklyLogs(snap.docs.map(d => ({ ...d.data(), id: d.id } as WeeklyLog)));
            setLogsReady(true);
        }, () => setLogsReady(true));
        const unsubAdj = onSharedSnapshot('payrollAdjustments', snap => {
            setAdjustments(snap.docs.map(d => ({ ...d.data(), id: d.id })));
        });
        const unsubWO = onSharedSnapshot('workOrders', snap => {
            setWorkOrders(snap.docs.map(d => ({ ...d.data(), id: d.id } as WorkOrder)));
        });
        const unsubAsmt = onSharedSnapshot('assignments', snap => {
            setAssignments(snap.docs.map(d => ({ ...d.data(), id: d.id } as WorkOrder)));
        });
        const unsubPlans = onSharedSnapshot('staffPayPlans', snap => {
            setStaffPayPlans(snap.docs.map(d => ({ ...d.data(), id: d.id } as StaffPayPlan)));
        }, () => setStaffPayPlans([]));
        const unsubEntries = onSharedSnapshot('staffPayEntries', snap => {
            setStaffPayEntries(snap.docs.map(d => ({ ...d.data(), id: d.id } as StaffPayEntry)));
        }, () => setStaffPayEntries([]));
        const unsubDisputes = onSnapshot(query(collection(db, 'payrollDisputes'), where('status', '==', 'open')), snap => {
            setOpenDisputes(snap.docs.map(d => ({ ...d.data(), id: d.id } as PayrollDispute)).sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '')));
        }, () => setOpenDisputes([]));
        return () => { unsubT(); unsubL(); unsubAdj(); unsubWO(); unsubAsmt(); unsubPlans(); unsubEntries(); unsubDisputes(); };
    }, []);

    // The open log is kept in the address (?log=<id>) so a refresh reopens it.
    const setLogParam = (id: string | null) => {
        try {
            const url = new URL(window.location.href);
            if (id) url.searchParams.set('log', id); else url.searchParams.delete('log');
            window.history.replaceState(window.history.state, '', url.toString());
        } catch { /* address unchanged */ }
    };
    const openReview = (log: WeeklyLog, tab?: 'post-approval') => { setReviewTab(tab); setReviewLog(log); setReviewOpen(true); setLogParam(log.id); };
    const setReviewOpenAndUrl = (open: boolean) => { setReviewOpen(open); if (!open) setLogParam(null); };
    useRecordLink('log', weeklyLogs, logsReady, log => {
        setReviewLog(log); setReviewOpen(true);
    }, () => {
        setReviewOpen(false); setReviewLog(null);
        toast({ title: 'Weekly log unavailable', description: 'This log is no longer available to your account.' });
    }, { consume: false });

    // Clicking a job inside an expanded log opens the shared job side panel.
    const [panelJob, setPanelJob] = useState<WorkOrder | null>(null);
    const [panelOpen, setPanelOpen] = useState(false);
    const openJobPanel = (item: WeeklyLogItem) => {
        const job = jobsById.get(item.workOrderId);
        if (!job) {
            toast({ variant: 'destructive', title: 'Job not found', description: `${item.workOrderId?.toUpperCase() || 'This entry'} has no matching job record (it may have been archived or deleted).` });
            return;
        }
        setPanelJob(job);
        setPanelOpen(true);
    };

    const staffTechs = useMemo(
        () => technicians.filter(t => !isClient(t)),
        [technicians]
    );


    const approvedLogsByTech = useMemo(() => {
        const approved = weeklyLogs.filter(l => l.status === 'Approved');
        const byTech: Record<string, { tech: Technician | undefined; logs: WeeklyLog[] }> = {};
        approved.forEach(log => {
            if (!byTech[log.techId]) {
                byTech[log.techId] = { tech: technicians.find(t => t.id === log.techId), logs: [] };
            }
            byTech[log.techId].logs.push(log);
        });
        Object.values(byTech).forEach(entry => entry.logs.sort(byWeekDesc));
        return Object.entries(byTech).sort(([, a], [, b]) => (a.tech?.name || '').localeCompare(b.tech?.name || ''));
    }, [weeklyLogs, technicians]);

    // The date shown on a log: when it was submitted, then — once payroll
    // approves it — when it was approved. Logs approved before approvals were
    // timestamped just read "Approved".
    const logStamp = (log: WeeklyLog): { label: string; iso: string | null } => {
        const approvedAt = (log as { approvedAt?: string | null }).approvedAt;
        if (log.status === 'Approved' && log.paid) return { label: 'Paid', iso: log.paidAt || null };
        if (log.status === 'Approved') return { label: 'Approved', iso: approvedAt || null };
        if (log.status !== 'Draft' && log.submittedAt) return { label: 'Submitted', iso: log.submittedAt };
        return { label: 'Not submitted', iso: null };
    };
    const fmtStamp = (iso: string | null, pattern: string) => {
        if (!iso) return '';
        try { return format(parseISO(iso), pattern); } catch { return ''; }
    };

    const filteredLogs = useMemo(() => {
        return weeklyLogs
            .filter(log => {
                if (techFilter !== 'all' && log.techId !== techFilter) return false;
                if (techQuery.trim()) {
                    const t = technicians.find(x => x.id === log.techId);
                    const hay = `${t?.name || ''} ${t?.preferredName || ''}`.toLowerCase();
                    if (!hay.includes(techQuery.trim().toLowerCase())) return false;
                }
                if (statusFilter !== 'all' && logDisplayStatus(log) !== statusFilter) return false;
                // Filter on the log's own "week of" date (the week's Monday,
                // 'MM-dd-yyyy'), never when it was submitted. The date inputs
                // give 'yyyy-MM-dd', so compare real dates.
                const weekStart = weekOfTime(log.weekOf);
                if (dateFrom || dateTo) {
                    if (weekStart === null) return false;
                    if (dateFrom && weekStart < inputDateTime(dateFrom)) return false;
                    if (dateTo && weekStart > inputDateTime(dateTo)) return false;
                }
                return true;
            })
            .sort(byWeekDesc);
    }, [weeklyLogs, technicians, techFilter, techQuery, statusFilter, dateFrom, dateTo]);

    const totals = useMemo(() => ({
        paid: filteredLogs.filter(l => logDisplayStatus(l) === 'Paid').reduce((s, l) => s + weeklyTotalOf(l), 0),
        approved: filteredLogs.filter(l => logDisplayStatus(l) === 'Approved').reduce((s, l) => s + weeklyTotalOf(l), 0),
        pending: filteredLogs.filter(l => l.status === 'Submitted').reduce((s, l) => s + weeklyTotalOf(l), 0),
        count: filteredLogs.length,
    }), [filteredLogs, payByLogId, staffPaidByLog]); // eslint-disable-line react-hooks/exhaustive-deps

    // Multiple Drafts are a data-integrity issue; a Draft beside an Approved
    // log can also hold later work that needs a fresh payroll review.
    const duplicateLogGroups = useMemo(() => {
        const byKey = new Map<string, WeeklyLog[]>();
        weeklyLogs.forEach(log => {
            const key = `${log.techId}__${log.weekOf}`;
            if (!byKey.has(key)) byKey.set(key, []);
            byKey.get(key)!.push(log);
        });
        return Array.from(byKey.entries())
            .filter(([, group]) => group.length > 1)
            .map(([key, group]) => ({ key, group, primary: pickPrimaryLog(group) }))
            .filter(({ group, primary }) => primary.duplicateAlertIgnoreSignature !== duplicateGroupSignature(group));
    }, [weeklyLogs]);

    const handleIgnoreDuplicateAlert = async (group: WeeklyLog[]) => {
        const key = `${group[0].techId}__${group[0].weekOf}`;
        setIgnoringKey(key);
        try {
            const primary = pickPrimaryLog(group);
            const signature = duplicateGroupSignature(group);
            await updateDoc(doc(db, 'weeklyLogs', primary.id), { duplicateAlertIgnoreSignature: signature });
            const adminId = auth.currentUser?.uid || currentUser?.id || '';
            const adminName = auth.currentUser?.displayName || currentUser?.name || 'Admin';
            await auditEvent('weeklyLogs', primary.id, adminId, adminName, 'ignored_duplicate_alert',
                `Ignored duplicate log alert for ${primary.techId}, week of ${primary.weekOf}: ${group.map(log => log.id).join(', ')}.`).catch(() => {});
            toast({ title: 'Alert dismissed', description: 'Both logs and their pay totals are unchanged.' });
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Could Not Ignore Alert', description: e.message });
        } finally {
            setIgnoringKey(null);
            setIgnoreGroup(null);
        }
    };

    const handleMergeDuplicateLogs = async (group: WeeklyLog[], confirmedApproved = false) => {
        const primary = pickPrimaryLog(group);
        if (primary.status === 'Approved' && !confirmedApproved) {
            setApprovedMergeGroup(group);
            return;
        }
        const key = `${group[0].techId}__${group[0].weekOf}`;
        setMergingKey(key);
        try {
            const adminId = auth.currentUser?.uid || currentUser?.id || '';
            const adminName = auth.currentUser?.displayName || currentUser?.name || 'Admin';
            const merged = await runTransaction(db, async tx => {
                // Read the current documents so a completion arriving while an
                // admin reviews the warning cannot be overwritten by the merge.
                const snapshots = await Promise.all(group.map(log => tx.get(doc(db, 'weeklyLogs', log.id))));
                if (snapshots.some(snap => !snap.exists())) throw new Error('One of these logs changed. Refresh and try again.');
                const current = snapshots.map(snap => ({ ...snap.data(), id: snap.id } as WeeklyLog));
                const kept = pickPrimaryLog(current);
                if (kept.id !== primary.id || (kept.status === 'Approved' && !confirmedApproved)) {
                    throw new Error('The approval state changed. Refresh and review the merge again.');
                }
                if ((kept as any).paid || (kept as any).archived) {
                    throw new Error('This log is paid or archived. Reconcile it before merging.');
                }
                const rest = current.filter(log => log.id !== kept.id);
                const items: WeeklyLogItem[] = [];
                const seenWoIds = new Set<string>();
                const reimbursements: FinancialRecord[] = [];
                const seenReimbIds = new Set<string>();
                const missingAssignmentReports: NonNullable<WeeklyLog['missingAssignmentReports']> = [];
                const seenReportIds = new Set<string>();
                const payAdjustments: NonNullable<WeeklyLog['payAdjustments']> = [];
                const seenAdjIds = new Set<string>();
                [kept, ...rest].forEach(log => {
                    (log.payAdjustments || []).forEach(a => {
                        if (!seenAdjIds.has(a.id)) { payAdjustments.push({ ...a, appliedLogId: kept.id, appliedWeekOf: kept.weekOf }); seenAdjIds.add(a.id); }
                    });
                    (log.items || []).forEach(item => {
                        if (!seenWoIds.has(item.workOrderId)) { items.push(item); seenWoIds.add(item.workOrderId); }
                    });
                    (log.reimbursements || []).forEach(r => {
                        if (!seenReimbIds.has(r.id)) { reimbursements.push(r); seenReimbIds.add(r.id); }
                    });
                    (log.missingAssignmentReports || []).forEach(r => {
                        if (!seenReportIds.has(r.id)) { missingAssignmentReports.push(r); seenReportIds.add(r.id); }
                    });
                });
                const totalPayout = computeWeeklyLogSettlement({ items, reimbursements, missingAssignmentReports, payAdjustments }, jobsById);
                tx.update(doc(db, 'weeklyLogs', kept.id), {
                    items, reimbursements, missingAssignmentReports, payAdjustments, totalPayout,
                    ...(kept.status === 'Approved' ? {
                        status: 'Submitted', submittedAt: new Date().toISOString(),
                        submittedBy: adminName, mergeReviewRequired: true,
                    } : {}),
                });
                rest.forEach(log => tx.delete(doc(db, 'weeklyLogs', log.id)));
                tx.set(doc(db, 'weeklyLogClaims', `${kept.techId}_${kept.weekOf}`), {
                    techId: kept.techId, weekOf: kept.weekOf, logId: kept.id,
                });
                return { kept, rest };
            });

            await auditEvent(
                'weeklyLogs', merged.kept.id, adminId, adminName, 'merged_duplicate',
                `Merged ${merged.rest.length} duplicate log${merged.rest.length > 1 ? 's' : ''} (${merged.rest.map(l => l.id).join(', ')}) for week of ${merged.kept.weekOf} into ${merged.kept.id}.${merged.kept.status === 'Approved' ? 'Prior approval reopened; payroll review required.' : ''}`
            ).catch(() => {});

            toast({ title: 'Logs merged', description: merged.kept.status === 'Approved'
                ? `Combined logs for ${merged.kept.weekOf}. Approval reopened; payroll review is required.`
                : `Combined ${group.length} logs for week of ${merged.kept.weekOf} into ${merged.kept.id.toUpperCase()}.` });
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Merge failed', description: e.message });
        } finally {
            setMergingKey(null);
        }
    };

    // Discards a duplicate log outright (no merge — its items are dropped).
    // The log identified as the original by pickPrimaryLog() is never
    // offered this button in the UI, but guard it here too in case a stale
    // click slips through a re-render.
    const handleDeleteDuplicateLog = async (log: WeeklyLog, primary: WeeklyLog) => {
        if (log.id === primary.id) return;
        setDeletingLogId(log.id);
        try {
            await deleteDoc(doc(db, 'weeklyLogs', log.id));
            const adminId = auth.currentUser?.uid || currentUser?.id || '';
            const adminName = auth.currentUser?.displayName || currentUser?.name || 'Admin';
            await auditEvent(
                'weeklyLogs', log.id, adminId, adminName, 'deleted_duplicate',
                `Deleted duplicate log ${log.id} (${log.items?.length || 0} item${(log.items?.length || 0) === 1 ? '' : 's'}) for week of ${log.weekOf} — original kept: ${primary.id}.`
            ).catch(() => {});
            toast({ title: 'Duplicate deleted', description: `Removed ${log.id.toUpperCase()}. Original ${primary.id.toUpperCase()} kept.` });
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Delete failed', description: e.message });
        } finally {
            setDeletingLogId(null);
            setLogToDelete(null);
        }
    };

    const toggleExpand = (id: string) => {
        setExpandedLogs(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };

    const handleExportCsv = () => {
        const rows = [['Week Of', 'Tech', 'Status', 'Work Pay', 'Reimbursements', 'Adjustments', 'Total Payout', 'Items', 'Staff Bank Paid', 'Total Pay']];
        filteredLogs.forEach(log => {
            const tech = technicians.find(t => t.id === log.techId);
            rows.push([
                log.weekOf,
                tech?.name || log.techId,
                log.status,
                payOf(log).jobPay.toFixed(2),
                payOf(log).reimbursementPay.toFixed(2),
                payOf(log).adjustmentPay.toFixed(2),
                String(settlementOf(log)),
                String(log.items?.length || 0),
                staffPaidOf(log).toFixed(2),
                weeklyTotalOf(log).toFixed(2),
            ]);
        });
        const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
        const blob = new Blob([csv], { type: 'text/csv' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `payroll-audit.csv`;
        a.click();
        URL.revokeObjectURL(url);
    };

    // Shared status colors (lib/status-styles.ts).
    const statusVariant = (s: string): any => TONE_BADGE[statusTone('log', s)];

    // Paged lists (see components/list-pager.tsx).
    const logsPager = usePaged(filteredLogs, PAGE_SIZES_LARGE, 'payroll-audit-logs', [techFilter, techQuery, statusFilter, dateFrom, dateTo]);
    // Everyone who has ever had a weekly log, A–Z — the dropdown lists.
    const loggingTechs = useMemo(() => {
        const ids = new Set(weeklyLogs.map(l => l.techId));
        return [...ids].map(id => ({ id, name: technicians.find(t => t.id === id)?.name || id }))
            .sort((a, b) => a.name.localeCompare(b.name));
    }, [weeklyLogs, technicians]);
    // Weeks that have any log, newest first.
    const logWeeks = useMemo(() => [...new Set(weeklyLogs.map(l => l.weekOf).filter(Boolean))]
        .sort((a, b) => (weekOfTime(b) ?? 0) - (weekOfTime(a) ?? 0)), [weeklyLogs]);
    const historyTechEntry = approvedLogsByTech.find(([id]) => id === historyTech)?.[1];
    const weekLogs = useMemo(() => weeklyLogs.filter(l => l.weekOf === historyWeek)
        .sort((a, b) => (technicians.find(t => t.id === a.techId)?.name || '').localeCompare(technicians.find(t => t.id === b.techId)?.name || '')),
        [weeklyLogs, historyWeek, technicians]);
    const weekNoLog = useMemo(() => {
        if (!historyWeek) return [];
        const has = new Set(weekLogs.map(l => l.techId));
        return loggingTechs.filter(t => !has.has(t.id));
    }, [historyWeek, weekLogs, loggingTechs]);
    const [allStubsFor, setAllStubsFor] = useState<Set<string>>(new Set());
    // One search box for disputes and adjustments: tech, week, reason, notes, amount.
    const adjQuery = adjSearch.trim().toLowerCase();
    const techNameOf = (id: string) => technicians.find(t => t.id === id)?.name || '';
    const logsById = useMemo(() => new Map(weeklyLogs.map(l => [l.id, l])), [weeklyLogs]);
    const canEditAdjustments = isSuperAdmin(currentUser) || getSubroles(currentUser).includes('payroll_admin');
    // New adjustments carry `at`; older record-only ones a `date`.
    const adjTime = (a: any) => (a.at ? new Date(a.at).getTime() : parseLocalDate(a.date)?.getTime() ?? 0) || 0;
    // Jobs on the chosen tech's approved/paid logs — what a manual adjustment can be for.
    // Holds tab: jobs whose pay is held until the customer pays.
    const heldCount = useMemo(() => heldJobs(weeklyLogs).length, [weeklyLogs]);
    const adjustJobChoices = useMemo(() => weeklyLogs
        .filter(l => l.techId === adjustForm.techId && l.status === 'Approved')
        .sort((a, b) => (b.weekOf.split('-').reverse().join('')).localeCompare(a.weekOf.split('-').reverse().join('')))
        .flatMap(l => (l.items || []).map(i => {
            const job = jobsById.get(i.workOrderId);
            return {
                key: `${l.id}|${i.workOrderId}`, log: l, workOrderId: i.workOrderId,
                label: `Week of ${l.weekOf} · ${jobLabelFor(job, i.workOrderId)}`,
                // What the search box matches: assignment #, WO #, job name, client.
                haystack: [i.workOrderId, job ? displayWorkOrderNumber(job) : '', job?.externalWorkOrderId, job?.title, job?.description, job?.clientName, l.weekOf]
                    .filter(Boolean).join(' ').toLowerCase(),
            };
        })),
        [weeklyLogs, adjustForm.techId, jobsById]);
    // "For job" search: assignment number, work order number or job name.
    const [adjJobQuery, setAdjJobQuery] = useState('');
    const adjJobMatches = useMemo(() => {
        const q = adjJobQuery.trim().toLowerCase();
        const words = q.split(/\s+/).filter(Boolean);
        return (words.length ? adjustJobChoices.filter(j => words.every(w => j.haystack.includes(w))) : adjustJobChoices).slice(0, 8);
    }, [adjustJobChoices, adjJobQuery]);
    const pickedAdjJob = adjustJobChoices.find(j => j.key === adjustForm.jobKey);
    // No job: a plain amount (+ or −). A job: the difference the calculator works out.
    const adjPayAmount = pickedAdjJob ? (adjCalc?.diff ?? 0) : (parseFloat(adjustForm.amount) || 0);
    // Copy before sorting — sorting the state array in render mutated it.
    const sortedAdjustments = useMemo(() => [...adjustments]
        .filter(a => !adjQuery || [techNameOf(a.techId), a.techId, a.reason, a.addedBy, a.by, a.date, a.jobLabel, a.sourceWeekOf, a.appliedWeekOf, String(a.amount ?? '')]
            .some(v => (v || '').toLowerCase().includes(adjQuery)))
        .sort((a, b) => adjTime(b) - adjTime(a)),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [adjustments, adjQuery, technicians]);
    const adjPager = usePaged(sortedAdjustments, PAGE_SIZES_LARGE, 'payroll-adjustments', [adjQuery]);

    const renderLogList = (logs: WeeklyLog[]) => (
        logs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border-sub p-16 text-center">
                <Receipt size={28} className="text-text-muted mx-auto mb-3" />
                <p className="text-[11px] font-bold text-text-muted">No logs match your filters</p>
            </div>
        ) : (
            <div className="space-y-2">
                {logs.map(log => {
                    const tech = technicians.find(t => t.id === log.techId);
                    const isExpanded = expandedLogs.has(log.id);
                    return (
                        <div key={log.id} className="rounded-xl border border-border-sub bg-bg-secondary overflow-hidden">
                            <div className="w-full flex items-center gap-2 sm:gap-3 p-3 hover:bg-bg-tertiary transition-colors text-left">
                                {/* Phones: name + amount on top, week · items · submitted underneath.
                                    sm and up: four aligned columns. */}
                                <button
                                    onClick={() => toggleExpand(log.id)}
                                    className="flex-1 min-w-0 flex flex-col gap-1 sm:grid sm:grid-cols-[minmax(0,1fr)_8rem_7rem_7rem] sm:gap-4 sm:items-center text-left"
                                >
                                    <div className="min-w-0 flex items-center justify-between gap-2 sm:block">
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-2 text-[13px] font-semibold text-text-primary min-w-0">
                                                <span className="truncate">{tech?.name || log.techId}</span>
                                                <Badge variant={statusVariant(logDisplayStatus(log))} className="sm:hidden text-[10px] h-5 shrink-0">{logDisplayStatus(log)}</Badge>
                                            </div>
                                            <p className="hidden sm:block text-[11px] text-text-muted font-mono whitespace-nowrap">Week of {log.weekOf} · {log.id.toUpperCase()}</p>
                                        </div>
                                        <div className="sm:hidden shrink-0 text-right">
                                            <p className="text-[13px] font-semibold font-mono text-text-green">${weeklyTotalOf(log).toFixed(2)}</p>
                                            <WeeklyPayBreakdown pay={payOf(log)} staffPaid={staffPaidOf(log)} stacked />
                                        </div>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:flex-col sm:items-start sm:gap-1">
                                        <Badge variant={statusVariant(logDisplayStatus(log))} className="hidden sm:inline-flex text-[10px] h-5 w-fit">{logDisplayStatus(log)}</Badge>
                                        <span className="sm:hidden text-[12px] text-text-muted whitespace-nowrap">
                                            Week of {log.weekOf} · {log.items?.length || 0} {log.items?.length === 1 ? 'job' : 'jobs'}
                                            {(() => { const st = logStamp(log); return st.iso ? ` · ${st.label.toLowerCase()} ${fmtStamp(st.iso, 'MM/dd')}` : log.status === 'Approved' ? ' · approved' : ''; })()}
                                        </span>
                                        {log.mergeReviewRequired && <span className="text-[11px] font-semibold text-accent-gold flex items-center gap-1"><AlertTriangle size={11} /> Needs reapproval</span>}
                                    </div>
                                    <div className="hidden sm:block text-right">
                                        <p className="text-[12px] font-bold font-mono text-text-green">
                                            ${weeklyTotalOf(log).toFixed(2)}
                                        </p>
                                        <WeeklyPayBreakdown pay={payOf(log)} staffPaid={staffPaidOf(log)} stacked />
                                        <p className="text-[10px] text-text-muted">{log.items?.length || 0} {log.items?.length === 1 ? 'job' : 'jobs'}</p>
                                    </div>
                                    <div
                                        className="hidden sm:block text-right text-[11px] text-text-muted leading-tight"
                                        title={(() => {
                                            const st = logStamp(log);
                                            const parts = [];
                                            if (log.submittedAt) parts.push(`Submitted ${fmtStamp(log.submittedAt, 'MM/dd/yyyy h:mm a')}`);
                                            if (st.label === 'Approved') parts.push(st.iso ? `Approved ${fmtStamp(st.iso, 'MM/dd/yyyy h:mm a')}${(log as any).approvedByName ? ` by ${(log as any).approvedByName}` : ''}` : 'Approved (time not recorded)');
                                            return parts.join('\n') || 'Not submitted yet';
                                        })()}
                                    >
                                        {(() => {
                                            const st = logStamp(log);
                                            if (!st.iso) return st.label;
                                            return <><span className="block text-[10px]">{st.label}</span>{fmtStamp(st.iso, 'MM/dd/yy h:mm a')}</>;
                                        })()}
                                    </div>
                                </button>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    className="shrink-0 h-10 w-10 p-0 sm:h-8 sm:w-auto sm:px-3"
                                    onClick={() => openReview(log)}
                                    aria-label="Audit log"
                                >
                                    <Receipt size={14} className="sm:mr-1.5" /><span className="hidden sm:inline">Audit log</span>
                                </Button>
                                <button onClick={() => toggleExpand(log.id)} className="shrink-0 flex h-10 w-8 items-center justify-center text-text-muted" aria-label={isExpanded ? 'Collapse' : 'Expand'}>
                                    {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                                </button>
                            </div>
                            {isExpanded && log.items && log.items.length > 0 && (
                                <div className="border-t border-border-sub divide-y divide-border-sub">
                                    {log.items.map((item: WeeklyLogItem) => {
                                        const disputed = item.confirmationStatus === 'disputed';
                                        const job = jobsById.get(item.workOrderId);
                                        return (
                                        <button
                                            type="button"
                                            key={item.id}
                                            onClick={() => openJobPanel(item)}
                                            className="w-full flex items-center justify-between gap-3 px-5 py-2.5 bg-bg-primary hover:bg-bg-tertiary transition-colors text-left"
                                            title={job ? 'Open job details' : 'Job record not found'}
                                        >
                                            <div className="min-w-0">
                                                <p className="text-[12px] font-bold text-text-primary font-mono">
                                                    {item.workOrderId?.toUpperCase() || item.id}
                                                    {job && <span className="ml-2 text-text-muted">WO {displayWorkOrderNumber(job)}</span>}
                                                </p>
                                                {job && <p className="text-[12px] text-text-secondary truncate">{job.title || job.description}</p>}
                                                {item.outcomeCode && <p className="text-[11px] text-text-muted">{item.outcomeCode.replace(/_/g, ' ')}</p>}
                                            </div>
                                            <div className="flex items-center gap-3">
                                                {item.confirmationStatus && (
                                                    <Badge variant={item.confirmationStatus === 'confirmed' ? 'active' : 'destructive'} className="text-[10px] h-4">
                                                        {item.confirmationStatus}
                                                    </Badge>
                                                )}
                                                <p className={cn(
                                                    'text-[11px] font-bold font-mono',
                                                    disputed ? 'text-text-muted line-through' : PAY_KIND_TEXT.job
                                                )}>
                                                    ${effectiveJobPay(item, jobsById.get(item.workOrderId)).toFixed(2)}
                                                </p>
                                            </div>
                                        </button>
                                        );
                                    })}
                                    {log.reimbursements && log.reimbursements.length > 0 && (
                                        <div className="px-5 py-2 bg-bg-primary/50">
                                            <p className="text-[10px] font-bold text-text-muted uppercase tracking-wider mb-1">Reimbursements</p>
                                            {log.reimbursements.map(r => (
                                                <div key={r.id} className="flex justify-between text-[11px] text-text-muted py-0.5">
                                                    <span>{r.description}</span>
                                                    <span className={cn("font-mono", PAY_KIND_TEXT.reimbursement)}>${r.amount.toFixed(2)}</span>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        )
    );

    return (
        <div className="space-y-5">
            {/* Payroll is its own page (in the menu) — no back link to Accounting. */}
            <PageHeader
                eyebrow="Finance"
                icon={Receipt}
                title="Payroll audit"
                subtitle="Every weekly log submission and approval, with disputes and adjustments."
                actions={
                    <div className="flex flex-wrap gap-2">
                        {(isSuperAdmin(currentUser) || getSubroles(currentUser).includes('payroll_admin')) && (
                            <WagesButton people={technicians} by={currentUser?.name || 'Payroll'} />
                        )}
                        <Button variant="outline" size="sm" className="h-9 border-border-main" onClick={handleExportCsv}>
                            <Download size={14} className="mr-1.5" /> Export CSV
                        </Button>
                    </div>
                }
            />

            {/* Summary. One shape for all three — they were three different
                hand-built chips, so the eye read them as unrelated things. */}
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:gap-3">
                {[
                    { icon: CheckCircle, label: 'Approved — awaiting payment', value: `$${totals.approved.toFixed(2)}`, tone: 'done' as const },
                    { icon: DollarSign, label: 'Paid', value: `$${totals.paid.toFixed(2)}`, tone: 'done' as const },
                    { icon: Clock, label: 'Submitted — awaiting approval', value: `$${totals.pending.toFixed(2)}`, tone: 'progress' as const },
                    { icon: DollarSign, label: `Log${totals.count !== 1 ? 's' : ''} shown`, value: String(totals.count), tone: 'neutral' as const },
                    { icon: AlertTriangle, label: 'Needs a decision', value: String(adjustments.length + heldCount), tone: (adjustments.length + heldCount) ? 'progress' as const : 'neutral' as const },
                ].map(c => (
                    <div key={c.label} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg border border-border-sub bg-bg-secondary px-3 py-2 sm:flex-none">
                        <c.icon size={13} className={cn('shrink-0', TONE_TEXT[c.tone])} />
                        <div className="min-w-0">
                            <p className={cn('text-[13px] font-bold tabular-nums leading-none', TONE_TEXT[c.tone])}>{c.value}</p>
                            <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-wider text-text-muted">{c.label}</p>
                        </div>
                    </div>
                ))}
            </div>

            {/* Duplicate Drafts merge directly. An Approved original requires
                explicit review before its status is reopened. */}
            {duplicateLogGroups.length > 0 && (
                <div className="space-y-2">
                    {duplicateLogGroups.map(({ key, group, primary }) => {
                        const tech = technicians.find(t => t.id === group[0].techId);
                        const totalItems = group.reduce((s, l) => s + (l.items?.length || 0), 0);
                        const uniqueItems = new Set(group.flatMap(l => (l.items || []).map(i => i.workOrderId))).size;
                        const superAdmin = isSuperAdmin(currentUser);
                        return (
                            <div key={key} className="rounded-lg bg-brand-red-dim/10 border border-brand-red/30 overflow-hidden">
                                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                                    <div className="flex items-center gap-3">
                                        <AlertTriangle size={16} className="text-brand-red shrink-0" />
                                        <div>
                                            <p className="text-[11px] font-bold text-brand-red">
                                                {group.length} duplicate logs — {tech?.name || group[0].techId} — week of {group[0].weekOf}
                                            </p>
                                            <p className="text-[12px] text-text-muted">
                                                {totalItems} total job entries across the {group.length} logs ({uniqueItems} unique) — merge combines everything, or delete an individual duplicate below.
                                            </p>
                                            {primary.status === 'Approved' && (
                                                <p className="text-[10px] font-bold text-accent-gold flex items-center gap-1 mt-1">
                                                    <AlertTriangle size={11} /> Needs review: merging will reopen this approved log.
                                                </p>
                                            )}
                                        </div>
                                    </div>
                                    {superAdmin ? (
                                        <div className="flex flex-wrap items-center gap-2">
                                            <Button
                                                size="sm" variant="outline"
                                                className="h-8 text-[10px] font-bold uppercase tracking-wider shrink-0"
                                                disabled={ignoringKey === key || mergingKey === key}
                                                onClick={() => setIgnoreGroup(group)}
                                            >
                                                {ignoringKey === key ? 'Ignoring…' : 'Ignore'}
                                            </Button>
                                            <Button
                                                size="sm"
                                                className="h-8 text-[10px] font-bold uppercase tracking-wider bg-brand-red hover:bg-brand-red-hover shrink-0"
                                                disabled={mergingKey === key || ignoringKey === key}
                                                onClick={() => handleMergeDuplicateLogs(group)}
                                            >
                                                <MergeIcon size={12} className="mr-1.5" />
                                                {mergingKey === key ? 'Merging…' : 'Merge'}
                                            </Button>
                                            <Button
                                                size="sm" variant="outline"
                                                className="h-8 text-[10px] font-bold uppercase tracking-wider border-brand-red/40 text-brand-red shrink-0"
                                                disabled={mergingKey === key || ignoringKey === key}
                                                onClick={() => setDeleteSelectionKey(current => current === key ? null : key)}
                                            >
                                                Delete
                                            </Button>
                                        </div>
                                    ) : (
                                        <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted shrink-0">Super admin required</p>
                                    )}
                                </div>
                                {superAdmin && deleteSelectionKey === key && (
                                    <p className="px-4 py-2 text-[10px] text-accent-gold border-t border-brand-red/20">
                                        Choose the extra log to delete below. Its entries will not be merged.
                                    </p>
                                )}
                                <div className="divide-y divide-brand-red/20 border-t border-brand-red/20 bg-bg-primary/40">
                                    {group.map(log => {
                                        const isPrimary = log.id === primary.id;
                                        return (
                                            <div key={log.id} className="flex items-center justify-between gap-3 px-4 py-2">
                                                <div className="flex items-center gap-2 min-w-0">
                                                    <span className="text-[12px] font-mono font-bold text-text-primary">{log.id}</span>
                                                    <Badge variant="outline" className="h-4 px-1.5 text-[10px] uppercase tracking-wider shrink-0">{logDisplayStatus(log)}</Badge>
                                                    <span className="text-[10px] text-text-muted uppercase font-bold tracking-wider shrink-0">{log.items?.length || 0} item{(log.items?.length || 0) === 1 ? '' : 's'}</span>
                                                </div>
                                                {isPrimary ? (
                                                    <span className="text-[10px] font-bold uppercase tracking-wider text-text-green shrink-0">Original — protected</span>
                                                ) : superAdmin && deleteSelectionKey === key ? (
                                                    <Button
                                                        size="sm"
                                                        variant="outline"
                                                        className="h-6 text-[10px] font-bold uppercase tracking-wider border-brand-red/40 text-brand-red hover:bg-brand-red-dim shrink-0"
                                                        disabled={deletingLogId === log.id}
                                                        onClick={() => setLogToDelete({ log, primary })}
                                                    >
                                                        {deletingLogId === log.id ? 'Deleting…' : 'Delete'}
                                                    </Button>
                                                ) : (
                                                    <span className="text-[10px] font-bold uppercase tracking-wider text-text-muted shrink-0">{superAdmin ? 'Extra — choose Delete above' : 'Extra — needs super admin'}</span>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            <AlertDialog open={!!ignoreGroup} onOpenChange={(open) => { if (!open) setIgnoreGroup(null); }}>
                <AlertDialogContent className="bg-bg-elevated border-border-main">
                    <AlertDialogHeader>
                        <AlertDialogTitle className="text-text-primary font-bold tracking-wide text-sm">Ignore duplicate alert?</AlertDialogTitle>
                        <AlertDialogDescription className="text-xs text-text-muted">
                            This hides the alert for these logs. Both logs, their job entries, and their pay totals stay unchanged, so overlapping jobs may still be counted twice. The alert will return if the job or reimbursement list, status, or number of logs changes.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel className="uppercase font-bold text-[10px] tracking-wider">Cancel</AlertDialogCancel>
                        <AlertDialogAction
                            className="uppercase font-bold text-[10px] tracking-wider"
                            onClick={() => { if (ignoreGroup) void handleIgnoreDuplicateAlert(ignoreGroup); }}
                        >
                            Ignore alert
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            <AlertDialog open={!!approvedMergeGroup} onOpenChange={(open) => { if (!open) setApprovedMergeGroup(null); }}>
                <AlertDialogContent className="bg-bg-elevated border-border-main">
                    <AlertDialogHeader>
                        <AlertDialogTitle className="text-text-primary font-bold tracking-wide text-sm flex items-center gap-2">
                            <AlertTriangle size={16} className="text-accent-gold" /> Review approved log merge
                        </AlertDialogTitle>
                        <AlertDialogDescription className="text-xs text-text-muted space-y-2">
                            <span className="block">This log was already Approved. Duplicate job entries will be kept once; the approved log's entry wins when the same job appears in both.</span>
                            <span className="block font-bold text-accent-gold">Merging will change the combined log to Submitted. Its new payout must be reviewed and approved again before it counts as approved pay.</span>
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel className="uppercase font-bold text-[10px] tracking-wider">Cancel</AlertDialogCancel>
                        <AlertDialogAction
                            className="bg-brand-red hover:bg-brand-red-hover uppercase font-bold text-[10px] tracking-wider"
                            onClick={() => {
                                const group = approvedMergeGroup;
                                setApprovedMergeGroup(null);
                                if (group) void handleMergeDuplicateLogs(group, true);
                            }}
                        >
                            Merge and require approval
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            <AlertDialog open={!!logToDelete} onOpenChange={(open) => { if (!open) setLogToDelete(null); }}>
                <AlertDialogContent className="bg-bg-elevated border-border-main">
                    <AlertDialogHeader>
                        <AlertDialogTitle className="text-text-primary font-bold tracking-wide text-sm">Delete duplicate log?</AlertDialogTitle>
                        <AlertDialogDescription className="text-xs text-text-muted">
                            {logToDelete && (
                                <>
                                    This permanently deletes <span className="font-mono font-bold text-text-primary">{logToDelete.log.id.toUpperCase()}</span> and
                                    its {logToDelete.log.items?.length || 0} item{(logToDelete.log.items?.length || 0) === 1 ? '' : 's'} — they are NOT merged into the
                                    original. The original log <span className="font-mono font-bold text-text-primary">{logToDelete.primary.id.toUpperCase()}</span> is
                                    kept untouched. If the duplicate has job entries the original doesn't, use Merge instead so nothing is lost.
                                    <span className="block mt-2 font-bold text-accent-gold">
                                        {(logToDelete.log.items || []).filter(item => !(logToDelete.primary.items || []).some(kept => kept.workOrderId === item.workOrderId)).length} unique job entries and{' '}
                                        {(logToDelete.log.reimbursements || []).filter(r => !(logToDelete.primary.reimbursements || []).some(kept => kept.id === r.id)).length} unique reimbursements would be removed.
                                    </span>
                                </>
                            )}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel className="uppercase font-bold text-[10px] tracking-wider">Cancel</AlertDialogCancel>
                        <AlertDialogAction
                            className="bg-brand-red hover:bg-brand-red-hover uppercase font-bold text-[10px] tracking-wider"
                            onClick={() => logToDelete && handleDeleteDuplicateLog(logToDelete.log, logToDelete.primary)}
                        >
                            Delete Duplicate
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            {/* Tabs */}
            <Tabs value={auditTab} onValueChange={setAuditTab} className="w-full">
                <TabsList className="border-b border-border-sub bg-transparent rounded-none h-auto p-0 gap-x-4 sm:gap-8 justify-start mb-4 w-full sm:w-auto">
                    {[
                        { value: 'weekly', label: 'Weekly', count: filteredLogs.length },
                        { value: 'projects', label: 'Project timesheets', short: 'Projects', count: 0 },
                        { value: 'history', label: 'Paystub history', short: 'Paystubs', count: approvedLogsByTech.length },
                        { value: 'staff', label: 'Staff bank', short: 'Staff bank', count: 0 },
                        { value: 'corrections', label: 'Adjustments & holds', short: 'Corrections', count: adjustments.length + heldCount + openDisputes.length },
                    ].map(t => (
                        <TabsTrigger key={t.value} value={t.value} className="tab-underline">
                            {'short' in t ? <><span className="sm:hidden">{t.short}</span><span className="hidden sm:inline">{t.label}</span></> : t.label}
                            {t.count > 0 && <span className="text-[10px] font-bold bg-bg-tertiary text-text-muted border border-border-sub px-1.5 py-0.5 rounded">{t.count}</span>}
                        </TabsTrigger>
                    ))}
                </TabsList>

                {/* ── Weekly ── */}
                <TabsContent value="weekly" className="m-0 space-y-4">
                    {/* Filters */}
                    <div className="flex flex-wrap gap-3 p-3 bg-bg-secondary/60 border border-border-sub rounded-xl">
                        <div className="flex flex-1 min-w-[260px] gap-2">
                            <div className="relative flex-1 min-w-0">
                                <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none" />
                                <input
                                    type="search"
                                    value={techQuery}
                                    onChange={e => setTechQuery(e.target.value)}
                                    placeholder="Search tech name…"
                                    aria-label="Search technician name"
                                    className="h-9 w-full rounded-lg border border-border-main bg-bg-primary pl-8 pr-3 text-[13px] text-text-primary placeholder:text-text-muted"
                                />
                            </div>
                            <Select value={techFilter} onValueChange={setTechFilter}>
                                <SelectTrigger className="h-9 w-[44%] sm:w-48 shrink-0" aria-label="Technician"><SelectValue placeholder="All technicians" /></SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="all">All technicians</SelectItem>
                                    {loggingTechs.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                                </SelectContent>
                            </Select>
                        </div>
                        {/* Even 3 + 2 grid on phones; one inline row from sm up. */}
                        <div className="grid w-full grid-cols-3 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center">
                            {(['all', 'Draft', 'Submitted', 'Approved', 'Paid', 'Rejected'] as const).map(s => (
                                <button
                                    key={s}
                                    onClick={() => setStatusFilter(s)}
                                    className={cn(
                                        'h-9 px-3 text-[10px] font-bold uppercase tracking-wider rounded-lg border transition-colors',
                                        statusFilter === s ? 'bg-brand-red text-white border-brand-red' : 'border-border-main text-text-muted hover:text-text-primary bg-bg-primary'
                                    )}
                                >
                                    {s === 'all' ? 'All' : s}
                                </button>
                            ))}
                        </div>
                        {/* From / to stay on one row (no wrap), even on phones. */}
                        <div className="flex w-full sm:w-auto flex-nowrap items-center gap-1.5">
                            <span className="text-[11px] font-medium text-text-muted whitespace-nowrap">Week of</span>
                            <input type="date" className="h-9 w-0 flex-1 sm:w-[132px] sm:flex-none min-w-0 px-2 rounded-lg border border-border-main bg-bg-primary text-[11px] font-bold text-text-primary" value={dateFrom} onChange={e => setDateFrom(e.target.value)} title="Week of — from" aria-label="Week of, from" />
                            <span className="text-[11px] text-text-muted">to</span>
                            <input type="date" className="h-9 w-0 flex-1 sm:w-[132px] sm:flex-none min-w-0 px-2 rounded-lg border border-border-main bg-bg-primary text-[11px] font-bold text-text-primary" value={dateTo} onChange={e => setDateTo(e.target.value)} title="Week of — to" aria-label="Week of, to" />
                            {(dateFrom || dateTo) && <button onClick={() => { setDateFrom(''); setDateTo(''); }} className="text-[11px] text-brand-red font-bold hover:underline">Clear</button>}
                        </div>
                    </div>
                    {/* Explained once, here, and only the kinds actually present
                        in what is on screen. */}
                    <PayKindLegend
                        className="px-1"
                        kinds={Array.from(new Set(logsPager.items.flatMap(l => presentKinds(breakdownOf(l)))))}
                    />
                    {renderLogList(logsPager.items)}
                    <ListPager pager={logsPager} noun="logs" />
                </TabsContent>


                {/* ── Paystub History ── */}
                <TabsContent value="history" className="m-0 space-y-3">
                    <div className="flex flex-wrap items-center gap-3 p-3 bg-bg-secondary/60 border border-border-sub rounded-xl">
                        <div className="tabs flex-nowrap" role="tablist" aria-label="History view">
                            {([['tech', 'By technician'], ['week', 'By week']] as const).map(([v, label]) => (
                                <button key={v} type="button" role="tab" aria-selected={historyView === v}
                                    className={cn('tab', historyView === v && 'active')} onClick={() => setHistoryView(v)}>{label}</button>
                            ))}
                        </div>
                        {historyView === 'tech' ? (
                            <Select value={historyTech} onValueChange={setHistoryTech}>
                                <SelectTrigger className="h-9 w-full sm:w-72" aria-label="Technician"><SelectValue placeholder="Choose a technician" /></SelectTrigger>
                                <SelectContent>
                                    {approvedLogsByTech.map(([id, { tech, logs }]) => (
                                        <SelectItem key={id} value={id}>{tech?.name || id} ({logs.length})</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        ) : (
                            <Select value={historyWeek} onValueChange={setHistoryWeek}>
                                <SelectTrigger className="h-9 w-full sm:w-72" aria-label="Week"><SelectValue placeholder="Choose a week" /></SelectTrigger>
                                <SelectContent>
                                    {logWeeks.map(w => <SelectItem key={w} value={w}>Week of {w}</SelectItem>)}
                                </SelectContent>
                            </Select>
                        )}
                    </div>

                    {historyView === 'tech' ? (
                        approvedLogsByTech.length === 0 ? (
                            <EmptyState icon={Receipt} title="No approved logs yet" description="Paystubs appear here once a weekly log is approved." />
                        ) : !historyTech || !historyTechEntry ? (
                            <EmptyState icon={Receipt} title="Choose a technician" description="Pick a name above to see their paystubs." />
                        ) : (() => {
                            const { tech, logs } = historyTechEntry;
                            const techId = historyTech;
                            return (
                                <div className="rounded-xl border border-border-sub bg-bg-secondary overflow-hidden">
                                    <div className="flex items-center justify-between px-4 py-3 bg-bg-tertiary/30 border-b border-border-sub">
                                        <div>
                                            <p className="text-[13px] font-semibold text-text-primary">{tech?.name || techId}</p>
                                            <p className="text-[12px] text-text-muted">{logs.length} approved logs · ${logs.reduce((s, l) => s + settlementOf(l), 0).toFixed(2)} total</p>
                                        </div>
                                        <Badge variant="active" className="text-[10px] h-5">{logs.length} stubs</Badge>
                                    </div>
                                    <div className="divide-y divide-border-sub">
                                        {(allStubsFor.has(techId) ? logs : logs.slice(0, 12)).map(log => (
                                            <div key={log.id} className="flex items-center justify-between px-4 py-2.5">
                                                <div>
                                                    <p className="text-[12px] font-semibold text-text-primary font-mono">Week of {log.weekOf}</p>
                                                    <p className="text-[11px] text-text-muted">{log.items?.length || 0} items</p>
                                                </div>
                                                <div className="flex items-center gap-2">
                                                    <p className="text-[12px] font-semibold font-mono text-text-green">${settlementOf(log).toFixed(2)}</p>
                                                    <Button variant="outline" size="sm" onClick={() => openReview(log)}><Receipt size={12} className="mr-1.5" /> Audit log</Button>
                                                    <Button variant="outline" size="sm" onClick={() => downloadPaystub(log, tech, techId, jobsById)}><Download size={12} className="mr-1.5" /> Stub</Button>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                    {logs.length > 12 && (
                                        <button
                                            className="w-full px-4 py-2 text-[12px] font-medium text-text-muted hover:text-text-primary border-t border-border-sub"
                                            onClick={() => setAllStubsFor(prev => { const n = new Set(prev); n.has(techId) ? n.delete(techId) : n.add(techId); return n; })}
                                        >
                                            {allStubsFor.has(techId) ? 'Show latest 12' : `Show all ${logs.length} stubs`}
                                        </button>
                                    )}
                                </div>
                            );
                        })()
                    ) : !historyWeek ? (
                        <EmptyState icon={Receipt} title="Choose a week" description="Pick a week above to see who turned in a log." />
                    ) : (
                        <div className="space-y-3">
                            {/* Who turned in a log this week, by status */}
                            <div className="flex flex-wrap gap-2 text-[12px]">
                                <span className="rounded-full border border-border-sub bg-bg-secondary px-3 py-1 font-medium text-text-primary">{weekLogs.length} {weekLogs.length === 1 ? 'log' : 'logs'}</span>
                                {(['Submitted', 'Approved', 'Paid', 'Rejected', 'Draft'] as const).map(st => {
                                    const n = weekLogs.filter(l => logDisplayStatus(l) === st).length;
                                    return n ? <Badge key={st} variant={statusVariant(st)} className="h-6 px-2.5 text-[12px]">{n} {st.toLowerCase()}</Badge> : null;
                                })}
                            </div>
                            <div className="rounded-xl border border-border-sub bg-bg-secondary overflow-hidden divide-y divide-border-sub">
                                {weekLogs.map(log => {
                                    const tech = technicians.find(t => t.id === log.techId);
                                    return (
                                        <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                                            <div className="min-w-0">
                                                <p className="text-[13px] font-semibold text-text-primary">{tech?.name || log.techId}</p>
                                                <p className="text-[11px] text-text-muted">
                                                    {log.items?.length || 0} items · {(() => { const st = logStamp(log); return st.iso ? `${st.label.toLowerCase()} ${fmtStamp(st.iso, 'MM/dd/yy h:mm a')}` : st.label.toLowerCase(); })()}
                                                </p>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                <Badge variant={statusVariant(logDisplayStatus(log))} className="text-[10px] h-5">{logDisplayStatus(log)}</Badge>
                                                <p className="text-[12px] font-semibold font-mono text-text-primary">${settlementOf(log).toFixed(2)}</p>
                                                <Button variant="outline" size="sm" onClick={() => openReview(log)}><Receipt size={12} className="mr-1.5" /> Audit log</Button>
                                                {log.status === 'Approved' && (
                                                    <Button variant="outline" size="sm" onClick={() => downloadPaystub(log, tech, log.techId, jobsById)}><Download size={12} className="mr-1.5" /> Stub</Button>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                            {weekNoLog.length > 0 && (
                                <div className="rounded-xl border border-dashed border-border-sub p-3">
                                    <p className="text-[12px] font-semibold text-text-primary mb-1">No log this week ({weekNoLog.length})</p>
                                    <p className="text-[12px] text-text-muted">{weekNoLog.map(t => t.name).join(', ')}</p>
                                </div>
                            )}
                        </div>
                    )}
                </TabsContent>

                {/* ── Adjustments & holds: pay moved by hand, in one place ──
                    They were separate tabs, so "is this person owed anything
                    outside their logs?" meant checking two. Both are money
                    payroll has moved deliberately, so they read together. */}
                <TabsContent value="corrections" className="m-0 space-y-6">
                    {openDisputes.length > 0 && (
                        <section className="space-y-3">
                            <div className="flex items-center gap-2 border-b border-border-sub pb-2">
                                <AlertTriangle size={13} className="text-brand-red" />
                                <h3 className="text-[13px] font-semibold text-text-primary">Waiting for your answer ({openDisputes.length})</h3>
                                <span className="text-[11px] text-text-muted">Pay a technician disputed after the log was approved</span>
                            </div>
                            <ul className="space-y-2">
                                {openDisputes.map(d => {
                                    const log = weeklyLogs.find(l => l.id === d.weeklyLogId);
                                    return (
                                        <li key={d.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-border-main bg-bg-secondary px-4 py-3">
                                            <div className="min-w-0 flex-1 basis-[220px]">
                                                <p className="text-[13px] font-semibold text-text-primary">{d.techName || 'Technician'} · {DISPUTE_REASON[d.reason] || 'Dispute'}</p>
                                                <p className="text-[12px] text-text-muted">Week of {displayDate(d.weekOf)}{d.workOrderId ? ` · ${d.workOrderId.toUpperCase()}` : ''} · sent {displayDate(d.createdAt)}</p>
                                                {d.notes && <p className="mt-1 text-[13px] text-text-secondary break-words">“{d.notes}”</p>}
                                            </div>
                                            <Button size="sm" className="h-9" disabled={!log} onClick={() => { if (log) openReview(log, 'post-approval'); }}>{log ? 'Review' : logsReady ? 'Log not found' : 'Loading…'}</Button>
                                        </li>
                                    );
                                })}
                            </ul>
                        </section>
                    )}
                    <section className="space-y-4">
                    <div className="flex items-center gap-2 border-b border-border-sub pb-2">
                        <Plus size={13} className={PAY_KIND_TEXT.adjustment} />
                        <h3 className="text-[13px] font-semibold text-text-primary">Adjustments</h3>
                        <span className="text-[11px] text-text-muted">Corrections paid on a later week</span>
                    </div>
                    {adjustments.length > 0 && (
                        <SearchField className="max-w-md" placeholder="Search tech, week, reason, notes…" value={adjSearch} onChange={setAdjSearch} />
                    )}

                    <div className="flex items-center justify-between">
                        <p className="text-[13px] font-semibold text-text-primary">{adjQuery ? `${sortedAdjustments.length} of ${adjustments.length}` : adjustments.length} adjustment{adjustments.length !== 1 ? 's' : ''}</p>
                        <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" className="h-8" disabled={cleaning} onClick={cleanDuplicateAdjustments}>{cleaning ? "Checking…" : "Clean up duplicates"}</Button>
                        <Button size="sm" className="h-8 bg-brand-red hover:bg-brand-red/90 text-white" onClick={() => setAdjustDialogOpen(true)}>
                            <Plus size={14} className="mr-1.5" /> Add adjustment
                        </Button>
                        </div>
                    </div>
                    <div className="rounded-xl border border-border-sub overflow-hidden">
                        <Table>
                            <TableHeader>
                                <TableRow className="border-border-sub">
                                    <TableHead className="text-text-muted">Tech</TableHead>
                                    <TableHead className="text-text-muted">Date</TableHead>
                                    <TableHead className="text-text-muted">Amount</TableHead>
                                    <TableHead className="text-text-muted">For</TableHead>
                                    <TableHead className="text-text-muted">Paid on</TableHead>
                                    <TableHead className="text-text-muted">Status</TableHead>
                                    <TableHead className="text-text-muted">Reason</TableHead>
                                    <TableHead className="text-text-muted">Added by</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {adjPager.items.map(adj => {
                                    const tech = technicians.find(t => t.id === adj.techId);
                                    const amount = parseFloat(adj.amount || 0);
                                    const ps = payoutStatus(adj, logsById);
                                    return (
                                        <TableRow key={adj.id} className="border-border-sub hover:bg-bg-secondary cursor-pointer" onClick={() => setEditingAdj(adj)} title="Edit adjustment">
                                            <TableCell className="font-bold text-[12px] text-text-primary">{tech?.name || adj.techId}</TableCell>
                                            <TableCell className="text-[12px] text-text-muted">{adjTime(adj) ? new Date(adjTime(adj)).toLocaleDateString() : '—'}</TableCell>
                                            <TableCell className={cn('text-[11px] font-bold font-mono whitespace-nowrap', PAY_KIND_TEXT.adjustment)}>
                                                {amount >= 0 ? '+' : ''}${amount.toFixed(2)}
                                                {adj.paidAmount != null && adj.correctAmount != null && (
                                                    <span className="block text-[10px] font-normal text-text-muted">${Number(adj.paidAmount).toFixed(2)} → ${Number(adj.correctAmount).toFixed(2)}</span>
                                                )}
                                            </TableCell>
                                            <TableCell className="text-[12px] text-text-muted max-w-[220px]">{adj.status ? adjustmentForText(adj).replace(/^For /, '') : '—'}</TableCell>
                                            <TableCell className="text-[12px] whitespace-nowrap">
                                                {adj.status === 'applied' ? <span className="text-text-primary">Week of {adj.appliedWeekOf}</span>
                                                    : adj.status === 'queued' ? <span className="text-accent-gold">Next log (none open)</span>
                                                    : <span className="text-text-muted" title="Added before adjustments were paid through logs">Record only</span>}
                                            </TableCell>
                                            <TableCell className="whitespace-nowrap">
                                                <span className={cn('rounded-full border px-2 py-0.5 text-[11px] font-semibold', PAYOUT_BADGE[ps.status])}>{PAYOUT_LABEL[ps.status]}</span>
                                                {ps.weekPaid && <span className="block text-[10px] text-accent-gold mt-0.5">Week paid — confirm</span>}
                                            </TableCell>
                                            <TableCell className="text-[12px] text-text-muted max-w-[200px] truncate" title={adj.reason || ''}>{adj.reason || '—'}</TableCell>
                                            <TableCell className="text-[12px] text-text-muted">{adj.by || adj.addedBy || '—'}</TableCell>
                                        </TableRow>
                                    );
                                })}
                                {sortedAdjustments.length === 0 && (
                                    <TableRow>
                                        <TableCell colSpan={8} className="text-center py-12 text-[13px] text-text-muted">{adjustments.length ? 'No adjustments match this search' : 'No adjustments yet'}</TableCell>
                                    </TableRow>
                                )}
                            </TableBody>
                        </Table>
                    </div>
                    <ListPager pager={adjPager} noun="adjustments" />
                    <PayrollAdjustmentDialog adj={editingAdj} techName={editingAdj ? (techNameOf(editingAdj.techId) || editingAdj.techId) : ''}
                        logs={weeklyLogs} jobsById={jobsById} by={currentUser?.name || 'Payroll'} canEdit={canEditAdjustments}
                        onClose={() => setEditingAdj(null)} />
                    </section>

                    <section className="space-y-4">
                        <div className="flex items-center gap-2 border-b border-border-sub pb-2">
                            <Clock size={13} className={PAY_KIND_TEXT.adjustment} />
                            <h3 className="text-[13px] font-semibold text-text-primary">Pay on hold</h3>
                            <span className="text-[11px] text-text-muted">Kept back until the customer pays</span>
                            {heldCount > 0 && (
                                <span className="ml-auto rounded border border-border-sub bg-bg-tertiary px-1.5 py-0.5 text-[10px] font-bold text-text-muted">{heldCount}</span>
                            )}
                        </div>
                        {heldCount > 0 ? (
                            <HeldJobsPanel logs={weeklyLogs} technicians={technicians} jobsById={jobsById} by={currentUser?.name || 'Payroll'} canEdit={canEditAdjustments} />
                        ) : (
                            <EmptyState compact icon={Clock} title="No jobs on hold" description="Use Hold pay on a job in a weekly log to keep it out of that week's pay until the customer pays." />
                        )}
                    </section>
                </TabsContent>

                {/* ── Staff pay: weekly bonuses and installments outside job logs ── */}
                <TabsContent value="staff" className="m-0">
                    <StaffPayPanel by={currentUser?.name || 'Payroll'} canEdit={canEditAdjustments} />
                </TabsContent>

                {/* ── Project timesheets: project hours by week, paid on that week's log ── */}
                <TabsContent value="projects" className="m-0">
                    <ProjectTimesheets technicians={technicians} approverName={currentUser?.name || 'Payroll'}
                        canEditRate={isSuperAdmin(currentUser) || getSubroles(currentUser).includes('payroll_admin')} />
                </TabsContent>
            </Tabs>

            {/* Add Adjustment Dialog */}
            <Dialog open={adjustDialogOpen} onOpenChange={setAdjustDialogOpen}>
                <DialogContent keepInput className="bg-bg-elevated border-border-main max-w-sm">
                    <DialogHeader>
                        <DialogTitle className="text-base font-semibold flex items-center gap-2">
                            <SlidersHorizontal size={14} className="text-brand-red" /> Add adjustment
                        </DialogTitle>
                    </DialogHeader>
                    <div className="space-y-3 py-2">
                        <div className="space-y-1">
                            <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Technician</Label>
                            <Select value={adjustForm.techId} onValueChange={v => { setAdjustForm(p => ({ ...p, techId: v, jobKey: '' })); setAdjCalc(null); }}>
                                <SelectTrigger className="h-9 text-[11px] bg-bg-secondary border-border-main"><SelectValue placeholder="Select tech..." /></SelectTrigger>
                                <SelectContent className="bg-bg-elevated border-border-main">
                                    {staffTechs.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-1">
                            <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">For job (optional)</Label>
                            {pickedAdjJob ? (
                                <div className="flex items-center gap-2 rounded-md border border-border-main bg-bg-secondary px-3 py-2">
                                    <span className="min-w-0 flex-1 text-[12px] text-text-primary break-words">{pickedAdjJob.label}</span>
                                    <button type="button" className="shrink-0 text-[12px] font-medium text-brand-red hover:underline"
                                        onClick={() => setAdjustForm(p => ({ ...p, jobKey: '' }))}>Change</button>
                                </div>
                            ) : (
                                <div className="space-y-1.5">
                                    <SearchField value={adjJobQuery} onChange={setAdjJobQuery}
                                        placeholder={adjustForm.techId ? 'Assignment #, WO # or job name' : 'Pick a technician first'} />
                                    {adjustForm.techId && (
                                        <div className="max-h-[220px] overflow-y-auto rounded-md border border-border-sub divide-y divide-border-sub">
                                            {adjJobMatches.length === 0 ? (
                                                <p className="px-3 py-3 text-[12px] text-text-muted">{adjustJobChoices.length ? 'No jobs match.' : 'No jobs on an approved week yet.'}</p>
                                            ) : adjJobMatches.map(j => (
                                                <button key={j.key} type="button" className="w-full px-3 py-2 text-left text-[12px] text-text-primary hover:bg-bg-tertiary"
                                                    onClick={() => { setAdjustForm(p => ({ ...p, jobKey: j.key })); setAdjCalc(null); setAdjJobQuery(''); }}>
                                                    {j.label}
                                                </button>
                                            ))}
                                            {!adjJobQuery.trim() && adjustJobChoices.length > adjJobMatches.length && (
                                                <p className="px-3 py-2 text-[11px] text-text-muted">Showing the latest {adjJobMatches.length} of {adjustJobChoices.length}. Search to find older jobs.</p>
                                            )}
                                        </div>
                                    )}
                                    <p className="text-[11px] text-text-muted">Leave empty if it isn’t for a specific job.</p>
                                </div>
                            )}
                        </div>
                        {pickedAdjJob ? (
                            <PayCorrectionCalculator key={pickedAdjJob.key}
                                job={jobsById.get(pickedAdjJob.workOrderId)}
                                item={(pickedAdjJob.log.items || []).find(i => i.workOrderId === pickedAdjJob.workOrderId)}
                                onChange={setAdjCalc} />
                        ) : (
                            <div className="space-y-1">
                                <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Amount (use negative to take money back)</Label>
                                <Input type="number" step="0.01" className="h-9 text-[11px] bg-bg-secondary border-border-main" placeholder="e.g. 100.00 or -100.00" value={adjustForm.amount} onChange={e => setAdjustForm(p => ({ ...p, amount: e.target.value }))} />
                                <p className="text-[11px] text-text-muted">Paid to the tech as entered. Link a job above to correct a job’s pay with the calculator.</p>
                            </div>
                        )}
                        <div className="space-y-1">
                            <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Reason</Label>
                            <Input className="h-9 text-[11px] bg-bg-secondary border-border-main" placeholder="Reason for adjustment" value={adjustForm.reason} onChange={e => setAdjustForm(p => ({ ...p, reason: e.target.value }))} />
                        </div>
                        <p className="text-[11px] text-text-muted leading-relaxed">Paid on the tech&apos;s next open log, labeled with the job it&apos;s for. If they have no open log, it goes on the next one.</p>
                    </div>
                    <DialogFooter className="gap-2">
                        <Button variant="outline" size="sm" onClick={() => setAdjustDialogOpen(false)} className="text-[10px] font-bold">Cancel</Button>
                        <Button size="sm" disabled={!adjustForm.techId || !adjPayAmount || !adjustForm.reason.trim() || adjustSaving} className="bg-brand-red hover:bg-brand-red/90 text-white text-[10px] font-bold" onClick={async () => {
                            setAdjustSaving(true);
                            try {
                                const job = adjustJobChoices.find(j => j.key === adjustForm.jobKey);
                                const adj = await createPayAdjustment({
                                    techId: adjustForm.techId,
                                    amount: adjPayAmount,
                                    ...(pickedAdjJob && adjCalc ? {
                                        paidAmount: adjCalc.techBefore, correctAmount: adjCalc.techAfter,
                                        laborBefore: adjCalc.laborBefore, laborAmount: adjCalc.laborAfter,
                                    } : {}),
                                    reason: adjustForm.reason,
                                    by: currentUser?.name || 'Payroll',
                                    workOrderId: job?.workOrderId ?? null,
                                    jobLabel: job ? jobLabelFor(jobsById.get(job.workOrderId), job.workOrderId) : null,
                                    sourceLogId: job?.log.id ?? null,
                                    sourceWeekOf: job?.log.weekOf ?? null,
                                });
                                toast({ title: 'Adjustment added', description: adj.status === 'applied' ? `Paid on ${techNameOf(adj.techId)}'s week of ${adj.appliedWeekOf}.` : `${techNameOf(adj.techId)} has no open log — it goes on the next one.` });
                                setAdjustForm({ techId: '', jobKey: '', amount: '', reason: '' }); setAdjCalc(null);
                                setAdjustDialogOpen(false);
                            } catch (e: any) {
                                toast({ variant: 'destructive', title: 'Could not add adjustment', description: e?.code === 'permission-denied' ? 'Only payroll admins can make pay adjustments.' : e.message });
                            } finally {
                                setAdjustSaving(false);
                            }
                        }}>
                            {adjustSaving ? 'Saving...' : 'Add adjustment'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <JobDetailDialog isOpen={panelOpen} setIsOpen={setPanelOpen} mission={panelJob} />

            {reviewLog && (
                <PayrollReviewDialog
                    isOpen={reviewOpen}
                    setIsOpen={setReviewOpenAndUrl}
                    log={reviewLog}
                    initialTab={reviewTab}
                    technician={technicians.find(t => t.id === reviewLog.techId)}
                    missions={missions}
                    allTechnicians={technicians}
                    allWeeklyLogs={weeklyLogs}
                    staffBankLogId={staffBankLogId}
                    onStatusChange={() => { /* weeklyLogs listener refreshes the list live */ }}
                />
            )}
        </div>
    );
}
