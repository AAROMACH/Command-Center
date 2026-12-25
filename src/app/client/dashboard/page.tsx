
'use client';

import { useClientPlan } from '@/components/client-plan-card';
import { useState, useEffect, useMemo } from 'react';
import dynamic from 'next/dynamic';
// Charts load after the page (recharts is heavy); same-height placeholder meanwhile.
const chartLoading = () => <div className="h-[160px] w-full animate-pulse rounded-md bg-bg-tertiary/40" />;
const RequestsChart = dynamic(() => import('./charts').then(m => m.RequestsChart), { ssr: false, loading: chartLoading });
const InvoiceChart = dynamic(() => import('./charts').then(m => m.InvoiceChart), { ssr: false, loading: chartLoading });
const ProgressChart = dynamic(() => import('./charts').then(m => m.ProgressChart), { ssr: false, loading: chartLoading });
import { db } from "@/lib/firebase";
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { useClientInvoices } from '@/hooks/use-client-invoices';
import { useClientData } from '@/hooks/use-client-data';
import type { ServiceRequest } from '@/lib/types';
import { useAuth } from '@/contexts/auth-context';
import { outstandingTotal } from '@/lib/invoice-balance';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { PageHeader } from '@/components/page-header';
import { StatCard } from '@/components/stat-card';
import { StatusBadge } from '@/components/status-badge';
import { EmptyState, LoadingState } from '@/components/empty-state';
import { requestDate, formatRequestDate, requestKind, requestStanding } from '../_lib/requests';
import { displayDate } from '@/lib/display-date';
import {
    LayoutDashboard,
    Briefcase,
    ClipboardList,
    MapPin,
    Calendar,
    ChevronRight,
    Coins,
    Activity,
    Clock,
    ChevronDown,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { cn } from '@/lib/utils';
import { jobDateTimeValue } from '@/lib/jobs';
import { AccountManagerCard } from '@/components/account-manager-card';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];


// Without a plan, requests are held to the standard 48-hour response.
const DEFAULT_RESPONSE_HOURS = 48;

export default function ClientDashboardPage() {
    const { user: currentUser, loading } = useAuth();
    const [myRequests, setMyRequests] = useState<ServiceRequest[]>([]);
    const [showTrends, setShowTrends] = useState(false);
    const router = useRouter();

    // Projects, jobs (pool + dispatched) and sent invoices, via the shared
    // client hooks — each query is filtered the way the rules allow, so none
    // is rejected outright.
    const { projects: myProjects, jobs: myWorkOrders, ready } = useClientData(currentUser);
    const myInvoices = useClientInvoices(currentUser);
    // Response target comes from the client's actual plan (was hard-coded by
    // plan id, with ids that didn't match the Plans page).
    const { plan: myPlan } = useClientPlan(currentUser);

    useEffect(() => {
        if (!currentUser?.id) return;
        let byId: ServiceRequest[] = [];
        let byCompany: ServiceRequest[] = [];
        const publish = () => {
            const m = new Map<string, ServiceRequest>();
            [...byId, ...byCompany].forEach(r => m.set(r.id, r));
            setMyRequests([...m.values()]);
        };
        const unsubs = [onSnapshot(
            query(collection(db, 'clientRequests'), where('clientId', '==', currentUser.id)),
            snap => { byId = snap.docs.map(d => ({ ...d.data(), id: d.id } as ServiceRequest)); publish(); }, () => {},
        )];
        if (currentUser.clientCompany) unsubs.push(onSnapshot(
            query(collection(db, 'clientRequests'), where('clientName', '==', currentUser.clientCompany)),
            snap => { byCompany = snap.docs.map(d => ({ ...d.data(), id: d.id } as ServiceRequest)); publish(); }, () => {},
        ));
        return () => unsubs.forEach(u => u());
    }, [currentUser?.id, currentUser?.clientCompany]);

    const responseTargets = useMemo(() => {
        const hours = myPlan?.benefits.responseHours || DEFAULT_RESPONSE_HOURS;
        const now = Date.now();
        return new Map(myRequests
            .filter(request => ['new', 'reviewed', 'pending_review'].includes(request.status))
            .map(request => {
                const submitted = requestDate(request);
                const remaining = submitted ? Math.max(0, hours - Math.max(0, now - submitted.getTime()) / 3_600_000) : null;
                return [request.id, remaining] as const;
            }));
    }, [myRequests, myPlan]);

    const outstandingBalance = useMemo(() => outstandingTotal(myInvoices), [myInvoices]);
    const dashboardProjects = useMemo(() =>
        [...myProjects].sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active')).slice(0, 4),
    [myProjects]);

    const recentActivity = useMemo(() => {
        return [...myWorkOrders]
            .sort((a, b) => jobDateTimeValue(b.scheduleDate, b.scheduleTime) - jobDateTimeValue(a.scheduleDate, a.scheduleTime))
            .slice(0, 5);
    }, [myWorkOrders]);

    const recentRequests = useMemo(() =>
        [...myRequests].sort((a, b) => {
            const urgency = (responseTargets.get(a.id) ?? Infinity) - (responseTargets.get(b.id) ?? Infinity);
            return urgency || (requestDate(b)?.getTime() ?? 0) - (requestDate(a)?.getTime() ?? 0);
        }).slice(0, 4),
    [myRequests, responseTargets]);

    const requestsByMonth = useMemo(() => {
        if (!showTrends) return [];
        const grouped: Record<string, number> = {};
        myRequests.forEach(r => {
            const d = requestDate(r);
            if (!d) return;
            const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            grouped[key] = (grouped[key] || 0) + 1;
        });
        return Object.entries(grouped).sort(([a], [b]) => a.localeCompare(b)).slice(-8)
            .map(([key, count]) => ({ month: `${MONTHS[Number(key.slice(5)) - 1]} ${key.slice(2, 4)}`, count }));
    }, [myRequests, showTrends]);

    const invoicePie = useMemo(() => {
        if (!showTrends) return [];
        const paid = myInvoices.filter(i => i.status === 'paid').length;
        const pending = myInvoices.filter(i => i.status === 'sent' || i.status === 'partial').length;
        const overdue = myInvoices.filter(i => i.status === 'overdue').length;
        return [
            { name: 'Paid', value: paid, color: 'var(--text-green)' },
            { name: 'Pending', value: pending, color: 'var(--accent-gold)' },
            { name: 'Overdue', value: overdue, color: 'var(--brand-red)' },
        ].filter(d => d.value > 0);
    }, [myInvoices, showTrends]);

    const projectProgress = useMemo(() =>
        showTrends ? myProjects.slice(0, 5).map(p => {
            const allTasks = (p.phases || []).flatMap((ph: any) => ph.tasks || []);
            const completed = allTasks.filter((t: any) => t.isCompleted).length;
            const total = allTasks.length;
            return { name: (p.name || 'Project').slice(0, 18), pct: total > 0 ? Math.round((completed / total) * 100) : 0 };
        }) : [],
        [myProjects, showTrends]
    );

    if (loading) {
        return (
            <div className="space-y-6">
                <Skeleton className="h-16 w-64" />
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-24 rounded-xl" />)}
                </div>
                <Skeleton className="h-64 rounded-xl" />
            </div>
        );
    }

    const chartCard = 'min-w-0 rounded-xl border border-border-main bg-bg-secondary p-4 shadow-sm';
    const chartTitle = 'mb-3 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-text-muted';
    const chartEmpty = (text: string) => (
        <div className="flex h-[160px] items-center justify-center"><p className="text-[12px] text-text-muted">{text}</p></div>
    );

    return (
        <div className="space-y-6">
            <PageHeader
                eyebrow="Client portal"
                icon={LayoutDashboard}
                title="Dashboard"
                subtitle={`Jobs, requests and invoices for ${currentUser?.clientCompany || currentUser?.name || 'your account'}.`}
            />

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label="Active projects" icon={Briefcase} value={myProjects.filter(p => p.status === 'active').length} onClick={() => router.push('/client/projects')} />
                <StatCard label="Open requests" icon={ClipboardList}
                    value={myRequests.filter(r => requestStanding(r, myWorkOrders, myProjects).stage !== 'done').length} onClick={() => router.push('/client/tickets')} />
                <StatCard label="Balance due" icon={Coins} tone={outstandingBalance > 0 ? 'progress' : 'done'} value={`$${outstandingBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`} onClick={() => router.push('/client/financials')} />
                <StatCard label="Jobs in progress" icon={Activity} value={myWorkOrders.filter(wo => wo.status === 'in-progress').length} />
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <div className="space-y-4 lg:col-start-3 lg:row-start-1">
                    <Card className="rounded-xl border-border-main bg-bg-secondary shadow-sm">
                        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
                            <CardTitle className="text-base font-semibold">Service requests</CardTitle>
                            <Button size="sm" onClick={() => router.push('/client/tickets')}>
                                View requests
                            </Button>
                        </CardHeader>
                        <CardContent className="p-0">
                            {recentRequests.length === 0 ? (
                                <div className="p-4 pt-0">
                                    <EmptyState compact icon={ClipboardList} title="No requests yet"
                                        action={<Button variant="outline" size="sm" onClick={() => router.push('/client/tickets')}>Submit a request</Button>} />
                                </div>
                            ) : (
                                <div className="divide-y divide-border-sub">
                                    {recentRequests.map(request => {
                                        const hours = responseTargets.get(request.id);
                                        const standing = requestStanding(request, myWorkOrders, myProjects);
                                        return (
                                            <button
                                                type="button"
                                                key={request.id}
                                                className="flex w-full flex-col gap-1.5 p-3 text-left transition-colors hover:bg-bg-tertiary"
                                                onClick={() => router.push(`/client/tickets?request=${encodeURIComponent(request.id)}`)}
                                            >
                                                <div className="flex w-full items-start justify-between gap-2">
                                                    <p className="line-clamp-1 flex-1 text-[13px] font-medium text-text-primary">{request.title || request.description}</p>
                                                    <StatusBadge kind="request" value={standing.value} label={standing.label} className="shrink-0" />
                                                </div>
                                                <p className="text-[12px] text-text-muted">
                                                    {requestKind(request)} · {formatRequestDate(request)}
                                                    {hours != null && (
                                                        <span className={cn('block pt-1 font-medium', hours === 0 ? 'text-brand-red' : 'text-text-muted')}>
                                                            {hours === 0 ? 'Response due' : Math.ceil(hours) + 'h to respond'}
                                                        </span>
                                                    )}
                                                </p>
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                        </CardContent>
                    </Card>
                    <AccountManagerCard client={currentUser} />
                </div>

                <div className="space-y-4 lg:col-span-2 lg:col-start-1 lg:row-start-1">
                    <Card className="rounded-xl border-border-main bg-bg-secondary shadow-sm">
                        <CardHeader className="flex flex-row items-center justify-between space-y-0 text-left">
                            <div>
                                <CardTitle className="text-base font-semibold">Projects</CardTitle>
                                <CardDescription>Status of your current projects.</CardDescription>
                            </div>
                            <Button asChild variant="outline" size="sm">
                                <Link href="/client/projects">View all</Link>
                            </Button>
                        </CardHeader>
                        <CardContent className="p-0">
                            {myProjects.length === 0 ? (
                                <div className="p-4 pt-0">
                                    {ready ? <EmptyState compact icon={Briefcase} title="No projects yet" description="Contact Aaromach to start a new project." /> : <LoadingState label="Loading…" rows={2} />}
                                </div>
                            ) : (
                                <div className="divide-y divide-border-sub">
                                    {dashboardProjects.map(project => (
                                        <Link key={project.id} href={`/client/projects?project=${encodeURIComponent(project.id)}`} className="group flex items-center justify-between p-4 text-left transition-colors hover:bg-bg-tertiary">
                                            <div className="mr-4 min-w-0 flex-1 space-y-1">
                                                <p className="truncate text-sm font-semibold text-text-primary">{project.name}</p>
                                                <div className="flex flex-wrap items-center gap-3 text-[12px] text-text-muted">
                                                    <span className="flex items-center gap-1.5">
                                                        <MapPin size={12} className="shrink-0" />
                                                        <span className="max-w-[160px] truncate">{project.location}</span>
                                                    </span>
                                                    <span className="flex items-center gap-1.5">
                                                        <Calendar size={12} />
                                                        {displayDate(project.startDate, 'Start date to be set')}
                                                    </span>
                                                </div>
                                            </div>
                                            <div className="flex shrink-0 items-center gap-3">
                                                <StatusBadge kind="job" value={project.status === 'active' ? 'in-progress' : project.status} label={project.status ? project.status.charAt(0).toUpperCase() + project.status.slice(1) : undefined} />
                                                <ChevronRight size={16} className="hidden text-text-muted transition-all group-hover:translate-x-1 group-hover:text-text-primary sm:block" />
                                            </div>
                                        </Link>
                                    ))}
                                </div>
                            )}
                        </CardContent>
                    </Card>

                    <Card className="rounded-xl border-border-main bg-bg-secondary shadow-sm">
                        <CardHeader className="text-left">
                            <CardTitle className="text-base font-semibold">Recent jobs</CardTitle>
                            <CardDescription>Latest technician visits and results.</CardDescription>
                        </CardHeader>
                        <CardContent className="p-0">
                            {recentActivity.length === 0 ? (
                                <div className="p-4 pt-0">
                                    {ready ? <EmptyState compact icon={Clock} title="No jobs yet" /> : <LoadingState label="Loading…" rows={2} />}
                                </div>
                            ) : (
                                <div className="divide-y divide-border-sub">
                                    {recentActivity.map(activity => (
                                        <div key={activity.id} className="flex items-center justify-between p-4 text-left">
                                            <div className="flex min-w-0 flex-1 items-center gap-3">
                                                <div className="shrink-0 rounded-md border border-border-sub bg-bg-tertiary p-2 text-text-muted">
                                                    <Clock size={14} />
                                                </div>
                                                <div className="min-w-0 text-left">
                                                    <p className="truncate text-[13px] font-medium text-text-primary">{activity.title || activity.description}</p>
                                                    <p className="mt-0.5 truncate text-[12px] text-text-muted">
                                                        {activity.location} · {displayDate(activity.scheduleDate, 'Date to be set')}
                                                    </p>
                                                </div>
                                            </div>
                                            <StatusBadge kind="job" value={activity.status} className="ml-3 shrink-0" />
                                        </div>
                                    ))}
                                </div>
                            )}
                        </CardContent>
                    </Card>
                </div>
            </div>

            <details className="rounded-xl border border-border-main bg-bg-secondary" onToggle={event => setShowTrends(event.currentTarget.open)}>
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-4 text-sm font-semibold text-text-primary [&::-webkit-details-marker]:hidden">
                    Trends
                    <ChevronDown size={15} className={cn('text-text-muted', showTrends && 'rotate-180')} />
                </summary>
                {showTrends && (
                    <div className="grid grid-cols-1 gap-4 px-4 pb-4 lg:grid-cols-3">
                        <div className={chartCard}>
                            <p className={chartTitle}><ClipboardList size={12} /> Requests per month</p>
                            {requestsByMonth.length > 0 ? (
                                <RequestsChart requestsByMonth={requestsByMonth} />
                            ) : chartEmpty('No requests yet')}
                        </div>
                        <div className={chartCard}>
                            <p className={chartTitle}><Coins size={12} /> Invoice status</p>
                            {invoicePie.length > 0 ? (
                                <InvoiceChart invoicePie={invoicePie} />
                            ) : chartEmpty('No invoices yet')}
                        </div>
                        <div className={chartCard}>
                            <p className={chartTitle}><Activity size={12} /> Project progress</p>
                            {projectProgress.length > 0 ? (
                                <ProgressChart projectProgress={projectProgress} />
                            ) : chartEmpty('No projects yet')}
                        </div>
                    </div>
                )}
            </details>
        </div>
    );
}
