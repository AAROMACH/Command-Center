'use client';

import { ClipboardCheck } from 'lucide-react';
import { useAuth } from '@/contexts/auth-context';
import Link from 'next/link';
import { subscribeTechAssignments } from '@/lib/tech-assignments';
import { useState, useEffect, useMemo } from 'react';
import { db } from "@/lib/firebase";
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { jobDateTimeValue, parseLocalDate } from '@/lib/jobs';
import { canAccessPath } from '@/lib/route-permissions';
import type { WorkOrder, WeeklyLog } from '@/lib/types';
import { computeWeeklyLogSettlement } from '@/lib/payroll';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Clock,
  Play, Pause,
  ClipboardList,
  Receipt,
  LogOut,
  Navigation,
  Check,
  CheckCircle2,
  Building2,
  MapPin,
  Activity,
  Calendar as CalendarIcon,
  TrendingUp,
  DollarSign,
  Briefcase,
} from 'lucide-react';

import { ScheduleBox } from './components/schedule-box';
import { useProjectSchedule } from '@/hooks/use-project-schedule';
import { ActiveProjectsCard } from './components/active-projects-card';
import { PageHeader } from '@/components/page-header';
import { PageLoading, EmptyState } from '@/components/empty-state';
import { StatusBadge } from '@/components/status-badge';
import { StatCard } from '@/components/stat-card';
import { MyTasksCard } from './components/my-tasks-card';
import { WeeklyLogDialog } from './components/weekly-log-dialog';
import { ReceiptUploadDialog } from './components/receipt-upload-dialog';
import { CheckInDialog } from './components/check-in-dialog';
import { LogSelectionDialog } from './components/log-selection-dialog';
import { JobDetailDialog } from '@/components/job-detail-dialog';
import { PortalSwitchButton } from '@/components/portal-switch-button';
import { useRouter } from 'next/navigation';
import { addWeeks, startOfWeek } from 'date-fns';
import { useTechJobActions } from '@/hooks/use-tech-job-actions';
import { ACTION_FOR_STATUS, type TechJobAction } from '@/lib/tech-job-actions';
import { cn } from '@/lib/utils';
import { canConfirm, canStartTrip, canCheckIn, canCheckOut, canComplete, canPause, canResume } from '@/lib/trip-flow';
import { useHelperLogSync } from '@/hooks/use-helper-log-sync';
import { techDisplayName } from '@/lib/utils';
import { displayDate } from '@/lib/display-date';
import { formatClock } from '@/lib/time-on-site';

export default function TechDashboardPage() {
    const { user: tech, hasPermission } = useAuth();
    const hasSiteWalks = hasPermission('tech.site_walks.create');
    const currentTechId = tech?.id || null;
    const projectSchedule = useProjectSchedule(currentTechId);
    // Files a completed job this tech helped on into their own weekly log —
    // mounted here too (not just tech/logs) so it fires as soon as a helper
    // lands on their dashboard, not only when they specifically open Logs.
    useHelperLogSync(currentTechId);
    const [allWorkOrders, setAllWorkOrders] = useState<WorkOrder[]>([]);
    const [unsubmittedLogs, setUnsubmittedLogs] = useState<WeeklyLog[]>([]);
    // Logs payroll sent back: the tech has to fix and resubmit these.
    const [returnedLogs, setReturnedLogs] = useState<WeeklyLog[]>([]);
    
    const [isLogSelectionOpen, setIsLogSelectionOpen] = useState(false);
    const [selectedLog, setSelectedLog] = useState<WeeklyLog | null>(null);
    const [isReceiptDialogOpen, setIsReceiptDialogOpen] = useState(false);
    const [isCheckInDialogOpen, setIsCheckInDialogOpen] = useState(false);
    const [selectedJob, setSelectedJob] = useState<WorkOrder | null>(null);
    const [isDetailOpen, setIsDetailOpen] = useState(false);
    
    const { run: runAction, weekDialog } = useTechJobActions(currentTechId, techDisplayName(tech));
    const router = useRouter();

    useEffect(() => {
        if (!currentTechId) return;
        const unsubAssignments = subscribeTechAssignments(currentTechId, setAllWorkOrders);
        const logQuery = query(collection(db, 'weeklyLogs'),
            where('techId', '==', currentTechId), where('status', 'in', ['Draft', 'Rejected']));
        const unsubLogs = onSnapshot(logQuery, snapshot => {
            const logs = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as WeeklyLog));
            setUnsubmittedLogs(logs.filter(log => log.status === 'Draft'));
            setReturnedLogs(logs.filter(log => log.status === 'Rejected'));
        });
        return () => { unsubAssignments(); unsubLogs(); };
    }, [currentTechId]);

    const activeJob = useMemo(() => {
        const current = allWorkOrders.find(job => job.status === 'in-progress')
            || allWorkOrders.find(canResume)
            || allWorkOrders.find(job => job.status === 'on-my-way');
        if (current) return current;

        const scheduleOrder = (job: WorkOrder) => parseLocalDate(job.scheduleDate)
            ? jobDateTimeValue(job.scheduleDate, job.scheduleTime) : Infinity;
        return allWorkOrders
            .filter(job => job.status === 'assigned' || job.status === 'confirmed')
            .sort((a, b) => scheduleOrder(a) - scheduleOrder(b))[0] ?? null;
    }, [allWorkOrders]);

    const hasActiveSession = useMemo(() => {
        return allWorkOrders.some(wo => wo.status === 'in-progress');
    }, [allWorkOrders]);


    const jobsById = useMemo(() => new Map(allWorkOrders.map(j => [j.id, j])), [allWorkOrders]);
    // Project managers have no pay pages, so no pay tile either.
    const seesPay = !tech || canAccessPath(tech, '/tech/earnings');

    // Live settlement: raw item.jobPay ignores the Field Nation fee/split and
    // overstated FN jobs.
    const expectedEarnings = useMemo(() =>
        unsubmittedLogs.reduce((sum, log) => sum + computeWeeklyLogSettlement(log, jobsById), 0),
    [unsubmittedLogs, jobsById]);

    const weeklyJobCount = useMemo(() => {
        const weekStart = startOfWeek(new Date(), { weekStartsOn: 1 });
        const weekEnd = addWeeks(weekStart, 1).getTime();
        // parseLocalDate reads both 'yyyy-MM-dd' and 'MM-dd-yyyy' (imported jobs).
        return allWorkOrders.filter(wo => {
            const d = parseLocalDate(wo.scheduleDate);
            return !!d && d.getTime() >= weekStart.getTime() && d.getTime() < weekEnd;
        }).length;
    }, [allWorkOrders]);


    // Same shared workflow as the calendar, assignments list and detail page
    // (lib/tech-job-actions.ts): trip records, history, weekly-log filing,
    // admin alerts. The schedule box routes through here too.
    const handleStatusTransition = async (woId: string, newStatus: WorkOrder['status']) => {
        const targetWO = allWorkOrders.find(wo => wo.id === woId);
        const action = ACTION_FOR_STATUS[newStatus];
        if (!targetWO || !action) return;
        await runAction(targetWO, action);
    };

    // A break and a check-out both land on 'checked-out', so these name the
    // action rather than going through the status map.
    const handleJobAction = async (woId: string, action: TechJobAction) => {
        const targetWO = allWorkOrders.find(wo => wo.id === woId);
        if (targetWO) await runAction(targetWO, action);
    };

    if (!currentTechId || !tech) {
        return (
            <PageLoading label="Loading your day…" />
        );
    }

    return (
        // pb-24: the floating help button sits bottom-right and covered the
        // last job card's Check in.
        <div className="space-y-5 pb-24">
            <PageHeader
                className="!flex-row !items-start !justify-between [&>.page-header-right]:shrink-0"
                eyebrow="Tech portal"
                icon={Activity}
                title={`Hi, ${tech.name?.split(' ')[0] || 'there'}`}
                subtitle="Your jobs, schedule and logs for today."
                actions={<div className="flex shrink-0 items-center gap-2">
                    {hasSiteWalks && (
                        <Button asChild variant="outline" size="icon" className="shrink-0 sm:w-auto sm:px-3">
                            <Link href="/tech/site-walks/new" aria-label="Start a site walk" title="Start a site walk"><ClipboardCheck size={16} aria-hidden /><span className="hidden sm:inline">Site walk</span></Link>
                        </Button>
                    )}
                    <PortalSwitchButton />
                </div>}
            />

            {/* Two-column layout */}
            <div className="flex flex-col lg:flex-row gap-5 items-start">

                {/* Left column — active job + schedule */}
                <div className="w-full flex-1 min-w-0 space-y-4">
                    {activeJob ? (
                        <Card className={cn(
                            "rounded-xl border-2 bg-bg-secondary shadow-sm cursor-pointer transition-all overflow-hidden",
                            activeJob.status === 'in-progress' ? "border-text-green shadow-[0_0_15px_color-mix(in_srgb,var(--text-green)_10%,transparent)]" : "border-brand-red bg-brand-red-dim/5"
                        )} onClick={() => { setSelectedJob(activeJob); setIsDetailOpen(true); }}>
                            <div className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
                                <div className="text-left space-y-2 flex-1 min-w-0">
                                    <div className="flex items-center gap-3">
                                        <span className="id-text">{(activeJob.id || '').toUpperCase()}</span>
                                        <StatusBadge kind="job" value={activeJob.status} label={canResume(activeJob) ? "On break" : undefined} />
                                    </div>
                                    <h2 className="text-[16px] font-semibold text-text-primary leading-snug">
                                        {activeJob.title || activeJob.description}
                                    </h2>
                                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                                        <p className="text-[12px] text-text-muted flex items-center gap-1.5 text-left">
                                            <Building2 size={12}/> {activeJob.clientName}
                                        </p>
                                        <p className="text-[12px] text-text-muted flex items-center gap-1.5 truncate max-w-[200px] text-left">
                                            <MapPin size={12} className="text-brand-red"/> {activeJob.location}
                                        </p>
                                        <p className="text-[12px] text-text-muted flex items-center gap-1.5 text-left">
                                            <CalendarIcon size={12} className="text-accent-gold"/> {displayDate(activeJob.scheduleDate, 'TBD')}
                                        </p>
                                        <p className="text-[12px] text-text-muted flex items-center gap-1.5 text-left">
                                            <Clock size={12} className="text-accent-gold"/> {formatClock(activeJob.scheduleTime)}
                                        </p>
                                    </div>
                                </div>
                                <div className="flex flex-wrap gap-2 shrink-0 self-stretch md:self-center">
                                    {canConfirm(activeJob) && (
                                        <Button onClick={(e) => { e.stopPropagation(); handleStatusTransition(activeJob.id, 'confirmed'); }} className="h-10 px-5 bg-accent-gold text-on-warning flex-1 md:flex-none">
                                            <Check size={14} className="mr-2"/> Confirm
                                        </Button>
                                    )}
                                    {canStartTrip(activeJob) && (
                                        <Button onClick={(e) => { e.stopPropagation(); handleStatusTransition(activeJob.id, 'on-my-way'); }} className="h-10 px-5 bg-brand-red text-white flex-1 md:flex-none">
                                            <Navigation size={14} className="mr-2"/> Start trip
                                        </Button>
                                    )}
                                    {canCheckIn(activeJob) && (
                                        <Button disabled={hasActiveSession} className="h-10 px-5 bg-text-green hover:bg-text-green/90 text-on-positive flex-1 md:flex-none" onClick={(e) => { e.stopPropagation(); handleStatusTransition(activeJob.id, 'in-progress'); }}>
                                            <Play size={14} className="mr-2 fill-current"/> Check in
                                        </Button>
                                    )}
                                    {canPause(activeJob) && (
                                        <Button variant="outline" className="h-10 px-5 border-accent-gold text-accent-gold hover:bg-accent-gold/10 flex-1 md:flex-none" onClick={(e) => { e.stopPropagation(); handleJobAction(activeJob.id, 'pause'); }}>
                                            <Pause size={14} className="mr-2"/> Break
                                        </Button>
                                    )}
                                    {canResume(activeJob) && (
                                        <Button className="h-10 px-5 bg-text-green hover:bg-text-green/90 text-on-positive flex-1 md:flex-none" onClick={(e) => { e.stopPropagation(); handleJobAction(activeJob.id, 'resume'); }}>
                                            <Play size={14} className="mr-2 fill-current"/> Back from break
                                        </Button>
                                    )}
                                    {canCheckOut(activeJob) && (
                                        <Button variant="outline" className="h-10 px-5 border-text-red text-text-red hover:bg-brand-red-dim flex-1 md:flex-none" onClick={(e) => { e.stopPropagation(); handleJobAction(activeJob.id, 'checkOut'); }}>
                                            <LogOut size={14} className="mr-2"/> Check out
                                        </Button>
                                    )}
                                    {/* canComplete already encodes which statuses may finish a
                                        job, so there is no second status check and no second
                                        Resume: a duplicate pair here once rendered three
                                        buttons at a time and ran a check-in a paused job
                                        refuses, which looked like checking in was broken. */}
                                    {canComplete(activeJob) && (
                                        <Button className="h-10 px-5 bg-text-green hover:bg-text-green/90 text-on-positive flex-1 md:flex-none" onClick={(e) => { e.stopPropagation(); handleJobAction(activeJob.id, 'complete'); }}>
                                            <CheckCircle2 size={14} className="mr-2"/> Complete
                                        </Button>
                                    )}
                                </div>
                            </div>
                        </Card>
                    ) : (
                        <EmptyState compact icon={CheckCircle2} title="No job in progress" description="Your next job shows up here when it's assigned to you." />
                    )}

                    <ScheduleBox workOrders={allWorkOrders} projectEntries={projectSchedule.entries} projectLoading={projectSchedule.loading} projectError={projectSchedule.error} onStatusTransition={handleStatusTransition} onJobAction={handleJobAction} />

                    <MyTasksCard techId={currentTechId} />
                </div>

                {/* Right column — quick actions, reliability, earnings, pending logs */}
                <div className="w-full lg:w-[300px] shrink-0 space-y-4">

                    <ActiveProjectsCard techId={currentTechId} projects={projectSchedule.projects} entries={projectSchedule.entries} loading={projectSchedule.loading} error={projectSchedule.error}/>
                    {/* Quick actions */}
                    <div className="space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                            <Button variant="outline" className="h-14 flex-col gap-1.5 relative bg-bg-secondary border-border-main hover:border-text-green hover:bg-green-dim/10 transition-all" onClick={() => setIsLogSelectionOpen(true)}>
                                <ClipboardList size={18} className="text-text-green" />
                                <span className="text-[13px] font-medium">Submit log</span>
                                {unsubmittedLogs.length > 0 && (
                                    <Badge className="absolute -top-1 -right-1 h-4 w-4 p-0 flex items-center justify-center text-[10px] bg-brand-red">{unsubmittedLogs.length}</Badge>
                                )}
                            </Button>
                            <Button variant="outline" className="h-14 flex-col gap-1.5 bg-bg-secondary border-border-main hover:border-accent-gold hover:bg-accent-gold-dim/10 transition-all" onClick={() => setIsReceiptDialogOpen(true)}>
                                <Receipt size={18} className="text-accent-gold" />
                                <span className="text-[13px] font-medium">Add receipt</span>
                            </Button>
                        </div>
                        <Button variant="outline" className="w-full h-14 flex-col gap-1.5 bg-bg-secondary border-border-main hover:border-brand-red hover:bg-brand-red-dim/10 transition-all" onClick={() => setIsCheckInDialogOpen(true)}>
                            <Play size={18} className="text-brand-red" />
                            <span className="text-[13px] font-medium">Check in</span>
                        </Button>
                    </div>

                    {/* Returned logs — fix and resubmit */}
                    {returnedLogs.length > 0 && (
                        <div className="space-y-2">
                            <p className="section-label px-1">Sent back by payroll</p>
                            {returnedLogs.map(log => (
                                <Card key={log.id} className="rounded-xl shadow-sm bg-bg-secondary border-brand-red/40 cursor-pointer hover:border-brand-red transition-all" onClick={() => router.push('/tech/logs')}>
                                    <CardContent className="p-3 flex items-center justify-between gap-2">
                                        <div className="min-w-0">
                                            <p className="text-[13px] font-semibold text-text-primary">Week of {displayDate(log.weekOf)}</p>
                                            <p className="text-[12px] text-text-muted">Fix what payroll flagged, then resubmit.</p>
                                        </div>
                                        <span className="shrink-0 text-[12px] font-semibold text-brand-red">Fix →</span>
                                    </CardContent>
                                </Card>
                            ))}
                        </div>
                    )}

                    {/* Pending logs */}
                    {unsubmittedLogs.length > 0 && (
                        <div className="space-y-2">
                            <p className="section-label px-1">Logs to submit</p>
                            {unsubmittedLogs.map(log => (
                                <Card key={log.id} className="rounded-xl shadow-sm bg-bg-secondary border-accent-gold/30 cursor-pointer hover:border-accent-gold transition-all" onClick={() => { setSelectedLog(log); }}>
                                    <CardContent className="p-3 flex items-center justify-between">
                                        <div>
                                            <p className="text-[13px] font-semibold text-text-primary">Week of {displayDate(log.weekOf)}</p>
                                            <p className="text-[12px] text-text-muted">{(log.items || []).length} {(log.items || []).length === 1 ? 'job' : 'jobs'}</p>
                                        </div>
                                        <span className="text-[12px] font-semibold text-accent-gold">Submit →</span>
                                    </CardContent>
                                </Card>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            {/* Stat cards */}
            <div className={cn("grid grid-cols-2 gap-3", seesPay && "md:grid-cols-3")}>
                <StatCard label="Jobs this week" icon={Briefcase} value={weeklyJobCount} onClick={() => router.push('/tech/assignments')} />
                {seesPay && <StatCard label="Expected pay" icon={DollarSign} tone="done" value={`≈ ${expectedEarnings.toFixed(0)}`} sub="From open logs" onClick={() => router.push('/tech/earnings')} />}
                <StatCard label="Draft logs" icon={TrendingUp} value={unsubmittedLogs.length} onClick={() => router.push('/tech/logs')} className={seesPay ? 'col-span-2 md:col-span-1' : undefined} />
            </div>

            <LogSelectionDialog isOpen={isLogSelectionOpen} setIsOpen={setIsLogSelectionOpen} logs={unsubmittedLogs} jobsById={jobsById} onSelect={setSelectedLog} />
            {isReceiptDialogOpen && <ReceiptUploadDialog isOpen={isReceiptDialogOpen} setIsOpen={setIsReceiptDialogOpen} workOrders={allWorkOrders} projects={[]} techId={currentTechId || ''} techName={tech?.name || ''} />}
            {isCheckInDialogOpen && <CheckInDialog isOpen={isCheckInDialogOpen} setIsOpen={setIsCheckInDialogOpen} workOrders={allWorkOrders.filter(w => w.status === 'assigned')} projects={[]} />}
            {isDetailOpen && <JobDetailDialog isOpen={isDetailOpen} setIsOpen={setIsDetailOpen} mission={selectedJob} />}
            {selectedLog && <WeeklyLogDialog isOpen={!!selectedLog} setIsOpen={() => setSelectedLog(null)} log={selectedLog} onSubmitted={() => setSelectedLog(null)} jobs={allWorkOrders} />}

            {weekDialog}
        </div>
    );
}
