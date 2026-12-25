'use client';
import dynamic from 'next/dynamic';

import { useState, useEffect, useMemo } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { db } from "@/lib/firebase";
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import { useClientProjects } from '@/hooks/use-client-data';
import { useClientSites } from '@/hooks/use-client-sites';
import { addressKey, findClientSite, sameAddress } from '@/lib/client-sites';
import { displayDate } from '@/lib/display-date';
import { isActiveJob, isCompletedJob } from '@/lib/jobs';
import type { Technician, WorkOrder, AssignmentTimeLog, Project, ProjectDocument } from '@/lib/types';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { 
    MapPin, 
    ChevronLeft,
    Users,
    Activity,
    Clock,
    Phone,
    UserCheck,
    Navigation,
    ShieldCheck,
    Calendar,
    Wrench,
    CheckCircle2,
    History,
    FileText,
    FolderOpen,
    ChevronRight,
    TrendingUp,
    AlertCircle,
    Info,
    ArrowUpRight,
    ExternalLink,
    Check,
    X,
    Eye
} from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { 
    Dialog, 
    DialogContent, 
    DialogHeader, 
    DialogTitle, 
    DialogDescription,
    DialogFooter,
    DialogTrigger,
    DialogClose
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { PageHeader } from '@/components/page-header';
import { EmptyState, LoadingState } from '@/components/empty-state';
import { StatCard } from '@/components/stat-card';
import { StatusBadge } from '@/components/status-badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { format, parseISO } from 'date-fns';
import { JobDetailDialog } from '@/components/job-detail-dialog';
import { formatClock } from '@/lib/time-on-site';

declare global {
  interface Window {
    gm_authFailure?: () => void;
  }
}

const LocationMap = dynamic(() => import('@/components/location-map'), { ssr: false });

export default function SiteDetailPage() {
    const params = useParams();
    const router = useRouter();
    const [currentUser, setCurrentUser] = useState<Technician | null>(null);
    const [liveCheckIns, setLiveCheckIns] = useState<AssignmentTimeLog[]>([]);
    const [mounted, setMounted] = useState(false);
    
    // Job Detail state
    const [isJobOpen, setIsJobOpen] = useState(false);
    const [selectedJob, setSelectedJob] = useState<WorkOrder | null>(null);

    useEffect(() => {
        setMounted(true);
        const userId = sessionStorage.getItem('currentUserId');
        if (!userId) return;
        return onSnapshot(doc(db, 'users', userId), (d) => {
            if (d.exists()) setCurrentUser({ ...d.data(), id: d.id } as Technician);
        });
    }, []);

    const { sites, jobs: allWorkOrders, ready } = useClientSites(currentUser);
    const allProjects = useClientProjects(currentUser);

    const id = decodeURIComponent(params.id as string);

    const siteData = useMemo(() => {
        const site = findClientSite(sites, allWorkOrders, id);
        if (!site) return null;
        const here = allWorkOrders.filter(wo => sameAddress(wo.location, site.location));
        return {
            ...site,
            activeAssignments: here.filter(wo => isActiveJob(wo) && wo.status !== 'cancelled'),
            historicalAssignments: here.filter(isCompletedJob),
            // A project's address is often shorter ("Columbus, OH") or longer than the site's.
            siteProjects: allProjects.filter(p => {
                const a = addressKey(p.location), b = addressKey(site.location);
                return !!a && !!b && (a.includes(b) || b.includes(a));
            }),
        };
    }, [sites, id, allWorkOrders, allProjects]);

    if (!mounted) return null;
    if (!siteData && !ready) return <LoadingState label="Loading site…" />;
    if (!siteData) return (
        <EmptyState icon={MapPin} title="Site not found" description="This site may have been removed or isn't on your account."
            action={<Button variant="outline" size="sm" onClick={() => router.push('/client/sites')}>Back to sites</Button>} />
    );

    const openCount = siteData.activeAssignments.length;
    return (
        <div className="space-y-6 relative">
            <PageHeader
                back={{ href: '/client/sites', label: 'Sites' }}
                eyebrow="Site"
                icon={MapPin}
                title={siteData.name}
                subtitle={siteData.location}
            />

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="space-y-6">
                    <Card className="rounded-xl bg-bg-secondary border-border-main overflow-hidden shadow-sm">
                        <div className="relative aspect-video w-full bg-bg-primary border-b border-border-sub">
                             <div className="absolute inset-0"><LocationMap location={siteData.location} /></div>
                        </div>
                        <CardContent className="p-5 space-y-4">
                            <div className="space-y-1 text-left">
                                <p className="text-[10px] font-semibold text-text-muted uppercase tracking-wider">Address</p>
                                <p className="text-[13px] font-medium text-text-primary">{siteData.location}</p>
                            </div>
                            <div className="space-y-1 pt-3 border-t border-border-sub text-left">
                                <p className="text-[10px] font-semibold text-text-muted uppercase tracking-wider flex items-center gap-1.5"><Phone size={12}/> Site contact</p>
                                <p className="text-[13px] text-text-primary">{[siteData.managerName, siteData.managerPhone].filter(Boolean).join(' · ') || 'Not provided'}</p>
                            </div>
                        </CardContent>
                    </Card>

                    <div className="grid grid-cols-3 gap-3">
                        <StatCard label="Visits" value={siteData.historicalAssignments.length + openCount} sub="All time" />
                        <StatCard label="Open jobs" value={openCount} tone={openCount > 0 ? 'progress' : 'done'} sub={openCount > 0 ? 'In progress' : 'All clear'} />
                        <StatCard label="Projects" value={siteData.siteProjects.length} sub="At this site" />
                    </div>
                </div>

                <div className="lg:col-span-2">
                    <Tabs defaultValue="activity" className="w-full">
                        <TabsList className="tabs mb-4">
                            <TabsTrigger value="activity" className="tab">Open jobs</TabsTrigger>
                            <TabsTrigger value="history" className="tab">Job history</TabsTrigger>
                            <TabsTrigger value="documents" className="tab">Documents</TabsTrigger>
                        </TabsList>

                        <TabsContent value="activity" className="space-y-6 mt-0">
                            <div className="space-y-3">
                                                                <div className="space-y-2">
                                    {siteData.activeAssignments.length > 0 ? siteData.activeAssignments.map(wo => (
                                        <Card 
                                            key={wo.id} 
                                            className="rounded-xl bg-bg-secondary border-border-main shadow-sm hover:border-text-muted transition-all cursor-pointer"
                                            onClick={() => { setSelectedJob(wo); setIsJobOpen(true); }}
                                        >
                                            <CardContent className="p-4 flex items-center justify-between">
                                                <div className="flex items-center gap-4 text-left">
                                                    <div className="p-2 bg-bg-tertiary rounded border border-border-sub text-text-muted">
                                                        <Wrench size={16} />
                                                    </div>
                                                    <div>
                                                        <p className="text-[13px] font-semibold text-text-primary">{wo.title || wo.description}</p>
                                                        <div className="flex items-center gap-3 mt-1">
                                                            <span className="text-[11px] text-text-muted font-mono">{wo.id.toUpperCase()}</span>
                                                            <div className="h-1 w-1 rounded-full bg-text-muted opacity-30" />
                                                            <span className="text-[12px] text-text-muted flex items-center gap-1">
                                                                <Clock size={12}/> {displayDate(wo.scheduleDate, 'Date to be set')}{wo.scheduleTime ? ` · ${formatClock(wo.scheduleTime)}` : ''}
                                                            </span>
                                                        </div>
                                                    </div>
                                                </div>
                                                <StatusBadge kind="job" value={wo.status} className="shrink-0" />
                                            </CardContent>
                                        </Card>
                                    )) : (
                                        <EmptyState compact icon={Wrench} title="No open jobs at this site" />
                                    )}
                                </div>
                            </div>
                        </TabsContent>

                        <TabsContent value="history" className="space-y-4 mt-0">
                            <div className="space-y-2">
                                {siteData.historicalAssignments.length > 0 ? siteData.historicalAssignments.map(wo => (
                                    <div 
                                        key={wo.id} 
                                        className="p-4 rounded-xl bg-bg-secondary border border-border-main shadow-sm flex items-center justify-between group hover:border-text-muted transition-colors cursor-pointer"
                                        onClick={() => { setSelectedJob(wo); setIsJobOpen(true); }}
                                    >
                                        <div className="flex items-center gap-4 text-left">
                                            <div className="p-2 bg-bg-tertiary rounded border border-border-sub text-text-green">
                                                <CheckCircle2 size={16} />
                                            </div>
                                            <div>
                                                <p className="text-[13px] font-semibold text-text-primary">{wo.title || wo.description}</p>
                                                <p className="text-[12px] text-text-muted mt-0.5">Completed {displayDate(wo.scheduleDate, 'Date to be set')} · {wo.id.toUpperCase()}</p>
                                            </div>
                                        </div>
                                        <StatusBadge kind="job" value="completed" />
                                    </div>
                                )) : (
                                    <EmptyState icon={History} title="No completed jobs at this site yet" />
                                )}
                            </div>
                        </TabsContent>

                        <TabsContent value="documents" className="space-y-4 mt-0">
                            <EmptyState icon={FileText} title="No site documents available" description="Site documents have not been made available in your portal. Contact Aaromach if you need a copy." />
                        </TabsContent>
                    </Tabs>
                </div>
            </div>

            <JobDetailDialog isOpen={isJobOpen} setIsOpen={setIsJobOpen} mission={selectedJob} />
        </div>
    );
}
