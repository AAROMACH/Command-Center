'use client';
import { ClientField, SiteAddressField, clientByName, useClientDirectory } from '@/components/client-fields';
import { PolishWriting } from '@/components/polish-writing';
import { mutateProject } from '@/lib/project-time-api';
import { createProjectInvoice } from '@/lib/project-billing';
import { usePricingSettings } from '@/hooks/use-billing';
import { projectLead } from '@/components/project-views';

import { useState, useMemo, useEffect } from 'react';
import type { Project, Technician, ProjectDocument, ProjectDailyLog } from '@/lib/types';
import Link from 'next/link';
import { 
  ChevronLeft, 
  MapPin, 
  Calendar, 
  Clock, 
  Users, 
  Edit, 
  Archive, 
  Check, 
  X, 
  ShieldAlert, 
  DollarSign, 
  Timer, 
  Building2, 
  User,
  FileText,
  Phone,
  LayoutDashboard,
  Eye,
  FileCheck
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { OverviewTab } from './overview-tab';
import { MilestonesTab } from './milestones-tab';
import { DocumentsTab } from './documents-tab';
import { TimesheetsTab } from './timesheets-tab';
import { PayoutsTab } from './payouts-tab';
import { ScheduleTab } from './schedule-tab';
import { readProjectSchedule, editableProjectWindows, projectCrewIds } from '@/lib/project-schedule';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { 
    Select, 
    SelectContent, 
    SelectItem, 
    SelectTrigger, 
    SelectValue 
} from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useRouter } from 'next/navigation';
import { Separator } from '@/components/ui/separator';
import { format, parseISO } from 'date-fns';
import { isAdmin, isSuperAdmin } from '@/lib/permissions';
import { canManageProjects, crewFields, isAssignedManager } from '@/lib/project-access';
import { NotificationService } from '@/lib/notification-service';
import { db } from '@/lib/firebase';
import { doc, updateDoc } from 'firebase/firestore';

type ProjectDetailClientProps = {
    project: Project;
    technicians: Technician[];
    documents: ProjectDocument[];
    timesheets: ProjectDailyLog[];
    /** 'manager' = a Project Manager in the Tech Portal: same tools, no
     *  Payouts tab or project economics (pay stays with payroll/super). */
    mode?: 'admin' | 'manager';
};

export function ProjectDetailClient({ project, technicians, documents, timesheets, mode = 'admin' }: ProjectDetailClientProps) {
    const manager = mode === 'manager';
    const { settings: pricing } = usePricingSettings();
    const basePath = manager ? '/tech/projects' : '/admin/projects';
    const [activeTab, setActiveTab] = useState('overview');
    const [isEditOpen, setIsEditOpen] = useState(false);
    const [editedProject, setEditedProject] = useState<Project>(project);
    const [editBase, setEditBase] = useState<Project>(project);
    const dir = useClientDirectory();
    const [currentUser, setCurrentUser] = useState<Technician | null>(null);
    
    const { toast } = useToast();
    const router = useRouter();

    useEffect(() => {
        const userId = sessionStorage.getItem('currentUserId');
        if (userId) {
            setCurrentUser(technicians.find(t => t.id === userId) || null);
        }
    }, [technicians]);

    // Older projects never saved the crew ids / named lead the security rules
    // read (only `team`). Fill them in the first time an admin or PM opens one.
    useEffect(() => {
        if (!currentUser || !(isAdmin(currentUser) || canManageProjects(currentUser))) return;
        const want = crewFields(project.team || []);
        const have = project.assignedTechnicianIds || [];
        const same = want.assignedTechnicianIds.length === have.length
            && want.assignedTechnicianIds.every(id => have.includes(id))
            && (project.projectLeadId || null) === want.projectLeadId;
        if (!same) updateDoc(doc(db, 'projects', project.id), want).catch(() => { /* next open retries */ });
    }, [currentUser, project.id, project.team, project.assignedTechnicianIds, project.projectLeadId]);

    const progress = useMemo(() => {
        const phases = project.phases || [];
        const allTasks = phases.flatMap(phase => phase.tasks || []);
        if (allTasks.length === 0) return 0;
        const completedTasks = allTasks.filter(task => task && task.isCompleted).length;
        return (completedTasks / allTasks.length) * 100;
    }, [project.phases]);

    const allTasksDone = useMemo(() => {
        const phases = project.phases || [];
        const allTasks = phases.flatMap(phase => phase.tasks || []);
        return allTasks.length > 0 && allTasks.every(t => t && t.isCompleted);
    }, [project.phases]);

    const isReadOnly = project.status === 'completed';
    const progressColor = progress === 100 ? 'green' : progress > 0 ? 'gold' : 'red';

    const formatDateDisplay = (dateStr: string) => {
        try {
          return format(parseISO(dateStr), "MM-dd-yyyy");
        } catch (e) {
          return dateStr;
        }
    };

    // Completing a project drafts its invoice (from the linked quote plus parts
    // added on site), ready to send from the Overview. Admins only — PMs can't
    // write invoices; the office creates it from the Overview instead.
    const draftInvoiceOnClose = async () => {
        if (manager) return;
        try {
            const id = await createProjectInvoice({ ...project, status: 'completed' } as Project, pricing);
            if (id) toast({ title: 'Invoice drafted', description: 'Open the project Overview to review and send it.' });
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Invoice not drafted', description: e.message });
        }
    };

    const handleSaveEdit = async () => {
        try {
            const docRef = doc(db, 'projects', project.id);
            const fields = ['name', 'client', 'clientId', 'location', 'onsiteContactName', 'onsiteContactPhone', 'scope',
                'siteAccessInstructions', 'startDate', 'startTime', 'estimatedDuration', 'projectBudget', 'estimatedHours', 'status'] as const;
            const patch = Object.fromEntries(fields.filter(k => editedProject[k] !== editBase[k] && editedProject[k] !== undefined)
                .map(k => [k, editedProject[k]]));
            if (patch.status === 'completed') {
                await mutateProject(project.id, { action: 'close', patch });
            } else if (Object.keys(patch).length) {
                await updateDoc(docRef, patch);
            }
            if (editedProject.status !== project.status) {
                NotificationService.notifyProjectManagers(project.id, 'Project status changed',
                    `${project.name} is now ${editedProject.status} (was ${project.status}).`, false);
            }
            if (editedProject.status === 'completed' && project.status !== 'completed') await draftInvoiceOnClose();
            setIsEditOpen(false);
            toast({
                title: "Project updated",
                description: "Your changes were saved.",
            });
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Save failed', description: e.message });
        }
    };

    const handleArchive = async () => {
        try {
            const docRef = doc(db, 'projects', project.id);
            await mutateProject(project.id, { action: 'close' });
            NotificationService.notifyProjectManagers(project.id, 'Project closed', `${project.name} was marked completed.`, false);
            await draftInvoiceOnClose();
            setIsEditOpen(false);
            toast({
                variant: "destructive",
                title: "Project closed",
                description: `${project.name} has been moved to the historical archive.`,
            });
            router.push(basePath);
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Could not close project', description: e.message });
        }
    };

    return (
        <div>
            <div className="detail-nav">
                <Link href={basePath} className="detail-back">
                    <ChevronLeft size={16} />
                    Back to Projects
                </Link>
                <div className="detail-breadcrumb">/ <span>{project.name}</span></div>
                <div className="ml-auto flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => { setEditedProject(project); setEditBase(project); setIsEditOpen(true); }} className="h-8 !text-[10px]">
                        {isReadOnly ? <Eye size={12} className="mr-1.5"/> : <Edit size={12} className="mr-1.5"/>}
                        {isReadOnly ? 'View details' : 'Edit project'}
                    </Button>
                </div>
            </div>

            <div className="project-detail-header">
                <div className="pdh-top">
                    <div className="text-left">
                        <div className="flex items-center gap-3 mb-1">
                            <h1 className="pdh-title">{project.name} — {project.location}</h1>
                             <Badge variant={project.status} className="capitalize">{project.status}</Badge>
                        </div>
                        <div className="pdh-meta">
                            <div className="pdh-meta-item"><MapPin size={12}/>{project.location}</div>
                            <div className="pdh-meta-item"><Calendar size={12}/>Started {formatDateDisplay(project.startDate)}</div>
                            <button type="button" onClick={() => setActiveTab('schedule')} className="pdh-meta-item hover:underline"><Calendar size={12}/>{editableProjectWindows(readProjectSchedule(project), projectCrewIds(project)).length} schedule windows · Edit schedule</button>
                            <div className="pdh-meta-item"><Clock size={12}/>Est. {project.estimatedDuration}</div>
                            <div className="pdh-meta-item"><User size={12}/>Lead: {projectLead(project, technicians)?.name || 'unassigned'}</div>
                            <div className="pdh-meta-item"><Users size={12}/>{(project.team || []).length} Technician(s)</div>
                        </div>
                    </div>
                </div>
                <div className="pdh-progress">
                    <div className="pdh-progress-label">Overall Progress</div>
                    <div className="progress-wrap !flex-1">
                        <div className="progress-track !h-[10px]"><div className={`progress-fill flashy ${progressColor}`} style={{ width: `${progress}%` }}></div></div>
                        <div className={`progress-pct !text-lg !text-${progressColor}`}>{Math.round(progress)}%</div>
                    </div>
                </div>
            </div>

            <div className="detail-tabs justify-center">
                <button className={`detail-tab ${activeTab === 'overview' ? 'active' : ''}`} onClick={() => setActiveTab('overview')}>Overview</button>
                <button className={`detail-tab ${activeTab === 'schedule' ? 'active' : ''}`} onClick={() => setActiveTab('schedule')}>Schedule</button>
                <button className={`detail-tab ${activeTab === 'milestones' ? 'active' : ''}`} onClick={() => setActiveTab('milestones')}>Milestones</button>
                <button className={`detail-tab ${activeTab === 'documents' ? 'active' : ''}`} onClick={() => setActiveTab('documents')}>Documents</button>
                <button className={`detail-tab ${activeTab === 'timesheets' ? 'active' : ''}`} onClick={() => setActiveTab('timesheets')}>Timesheets</button>
                {!manager && <button className={`detail-tab ${activeTab === 'payouts' ? 'active' : ''}`} onClick={() => setActiveTab('payouts')}>Payouts</button>}
            </div>

            <div className="tab-content">
                {activeTab === 'overview' && <OverviewTab project={project} allTechnicians={technicians} dailyLogs={timesheets} showMoney={!manager || isAssignedManager(project, currentUser?.id)} economicsFromServer={manager} />}
                {activeTab === 'schedule' && <ScheduleTab key={project.id} project={project} technicians={technicians} readOnly={isReadOnly} />}
                {activeTab === 'milestones' && <MilestonesTab project={project} technicians={technicians} documents={documents} />}
                {activeTab === 'documents' && <DocumentsTab project={project} documents={documents} />}
                {activeTab === 'timesheets' && <TimesheetsTab timesheets={timesheets} technicians={technicians} project={project} canCorrect={isAdmin(currentUser)} />}
                {activeTab === 'payouts' && !manager && <PayoutsTab projectId={project.id} technicians={technicians} />}
            </div>

            <Dialog open={isEditOpen} onOpenChange={setIsEditOpen}>
                <DialogContent className="sm:max-w-[900px] bg-bg-elevated border-border-default p-0 flex flex-col max-h-[95vh]">
                    <DialogHeader className="p-6 pb-2 border-b border-border-sub bg-bg-tertiary/30">
                        <div className="flex items-center justify-between">
                            <div className="text-left">
                                <DialogTitle className="font-bold text-lg">
                                    {isReadOnly ? 'Project details' : 'Edit project'}
                                </DialogTitle>
                                <DialogDescription>Project Identifier: <span className="text-brand-red font-mono">{(project.id || '').toUpperCase()}</span>.</DialogDescription>
                            </div>
                            {!isReadOnly && (
                                <div className="flex items-center gap-3">
                                    <AlertDialog>
                                        <AlertDialogTrigger asChild>
                                            <Button variant="ghost" className="h-8 px-2 text-[10px] text-text-muted hover:text-text-red hover:bg-brand-red/10 uppercase tracking-wider font-bold">
                                                <Archive size={12} className="mr-1.5"/> Archive Project
                                            </Button>
                                        </AlertDialogTrigger>
                                        <AlertDialogContent className="bg-bg-elevated border-border-main">
                                            <AlertDialogHeader className="text-left">
                                                <AlertDialogTitle className="font-bold">Authorize Archival?</AlertDialogTitle>
                                                <AlertDialogDescription className="text-xs">
                                                    Warning: This will terminate the active lifecycle of project <span className="font-bold text-text-primary">{project.name}</span>. The folder will move to historical storage.
                                                </AlertDialogDescription>
                                            </AlertDialogHeader>
                                            <AlertDialogFooter>
                                                <AlertDialogCancel className="text-[10px] font-bold">Cancel</AlertDialogCancel>
                                                <AlertDialogAction onClick={handleArchive} className="bg-brand-red hover:bg-brand-red-hover text-[10px] font-bold">
                                                    Confirm Archival
                                                </AlertDialogAction>
                                            </AlertDialogFooter>
                                        </AlertDialogContent>
                                    </AlertDialog>
                                    
                                    <Separator orientation="vertical" className="h-4 bg-border-sub" />

                                    <Label className="text-[10px] font-bold text-text-muted">Status</Label>
                                    <Select value={editedProject.status} onValueChange={(val: any) => setEditedProject({...editedProject, status: val})}>
                                        <SelectTrigger className="h-8 w-[140px] bg-bg-primary text-[10px] uppercase font-bold tracking-wider">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="active">Active</SelectItem>
                                            <SelectItem value="on-hold">On Hold</SelectItem>
                                            <SelectItem value="completed" disabled={!(isAdmin(currentUser) || canManageProjects(currentUser)) || !allTasksDone}>
                                                Completed {!allTasksDone && '(Milestones Pending)'}
                                            </SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>
                            )}
                            {isReadOnly && (
                                <Badge variant="active" className="h-6 px-4 font-bold">
                                    Completed
                                </Badge>
                            )}
                        </div>
                    </DialogHeader>

                    <div className="flex-1 overflow-y-auto px-6 py-6 space-y-8">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-12 gap-y-8">
                            <div className="space-y-6">
                                <h3 className="text-[10px] font-bold text-brand-red uppercase tracking-wider flex items-center gap-2 border-b border-border-sub pb-2 text-left">
                                    <Building2 size={12}/> Name &amp; location
                                </h3>
                                <div className="space-y-4">
                                    <div className="space-y-2 text-left">
                                        <Label className="text-[10px] font-bold text-text-muted">Project Name</Label>
                                        <Input 
                                            disabled={isReadOnly}
                                            value={editedProject.name || ''} 
                                            onChange={e => setEditedProject({...editedProject, name: e.target.value})}
                                            className="bg-bg-primary h-10 text-xs font-bold"
                                        />
                                    </div>
                                    <div className="space-y-2 text-left">
                                        <Label className="text-[10px] font-bold text-text-muted">Client Entity</Label>
                                        {isReadOnly ? <Input disabled value={editedProject.client || ''} className="bg-bg-primary h-10 text-xs" /> : (
                                            <ClientField value={editedProject.client || ''} clientId={editedProject.clientId} clients={dir.clients} className="bg-bg-primary h-10 text-xs"
                                                onChange={(name, c) => setEditedProject({ ...editedProject, client: name, ...(c ? { clientId: c.id } : {}) })} />
                                        )}
                                    </div>
                                    <div className="space-y-2 text-left">
                                        <Label className="text-[10px] font-bold text-text-muted">Address</Label>
                                        <div className="relative">
                                            <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-muted" />
                                            {isReadOnly ? <Input disabled value={editedProject.location || ''} className="bg-bg-primary h-10 text-xs pl-10" /> : (
                                                <SiteAddressField value={editedProject.location || ''} sites={dir.sites}
                                                    clientId={editedProject.clientId || clientByName(dir.clients, editedProject.client)?.id}
                                                    onChange={addr => setEditedProject({ ...editedProject, location: addr })} className="bg-bg-primary h-10 text-xs pl-10" />
                                            )}
                                        </div>
                                    </div>
                                    <div className="grid grid-cols-2 gap-4">
                                        <div className="space-y-2 text-left">
                                            <Label className="text-[10px] font-bold text-text-muted">On-Site Contact Name</Label>
                                            <div className="relative">
                                                <User className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-muted" />
                                                <Input 
                                                    disabled={isReadOnly}
                                                    placeholder="Contact Name"
                                                    value={editedProject.onsiteContactName || ''} 
                                                    onChange={e => setEditedProject({...editedProject, onsiteContactName: e.target.value})}
                                                    className="bg-bg-primary h-10 text-xs pl-10"
                                                />
                                            </div>
                                        </div>
                                        <div className="space-y-2 text-left">
                                            <Label className="text-[10px] font-bold text-text-muted">On-Site Contact Phone</Label>
                                            <div className="relative">
                                                <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-muted" />
                                                <Input
                                                    type="tel"
                                                    inputMode="tel"
                                                    disabled={isReadOnly}
                                                    placeholder="Phone Number"
                                                    value={editedProject.onsiteContactPhone || ''}
                                                    onChange={e => setEditedProject({...editedProject, onsiteContactPhone: e.target.value})}
                                                    className="bg-bg-primary h-10 text-xs pl-10"
                                                />
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <div className="space-y-6">
                                <h3 className="text-[10px] font-bold text-accent-gold uppercase tracking-wider flex items-center gap-2 border-b border-border-sub pb-2 text-left">
                                    <ShieldAlert size={12}/> Scope &amp; notes
                                </h3>
                                <div className="space-y-4">
                                    <div className="space-y-2 text-left">
                                        <Label className="text-[10px] font-bold text-text-muted">Scope of work</Label>
                                        <Textarea 
                                            disabled={isReadOnly}
                                            value={editedProject.scope || ''} 
                                            onChange={e => setEditedProject({...editedProject, scope: e.target.value})}
                                            className="bg-bg-primary h-24 text-[11px] leading-relaxed resize-none"
                                            placeholder="Define primary objectives and technical requirements..."
                                        />
                                        {!isReadOnly && (
                                          <PolishWriting
                                            kind="project"
                                            title={editedProject.name || ''}
                                            scope={editedProject.scope || ''}
                                            context={{
                                              clientName: editedProject.client,
                                              location: editedProject.location,
                                            }}
                                            onApply={patch => setEditedProject({
                                              ...editedProject,
                                              ...(patch.title !== undefined ? { name: patch.title } : {}),
                                              ...(patch.scope !== undefined ? { scope: patch.scope } : {}),
                                            })}
                                          />
                                        )}
                                    </div>
                                    <div className="space-y-2 text-left">
                                        <Label className="text-[10px] font-bold text-text-muted">Access Instructions</Label>
                                        <Textarea 
                                            disabled={isReadOnly}
                                            value={editedProject.siteAccessInstructions || ''} 
                                            onChange={e => setEditedProject({...editedProject, siteAccessInstructions: e.target.value})}
                                            className="bg-bg-primary h-20 text-[11px] leading-relaxed resize-none"
                                            placeholder="Parking, entry codes, badge requirements..."
                                        />
                                    </div>
                                </div>
                            </div>

                            <div className="space-y-6">
                                <h3 className="text-[10px] font-bold text-brand-red uppercase tracking-wider flex items-center gap-2 border-b border-border-sub pb-2 text-left">
                                    <Clock size={12}/> Schedule & Duration
                                </h3>
                                <div className="space-y-4">
                                    <div className="grid grid-cols-2 gap-4">
                                        <div className="space-y-2 text-left">
                                            <Label className="text-[10px] font-bold text-text-muted">Start Date</Label>
                                            <Input 
                                                disabled={isReadOnly}
                                                type="date"
                                                value={editedProject.startDate || ''} 
                                                onChange={e => setEditedProject({...editedProject, startDate: e.target.value})}
                                                className="bg-bg-primary h-10 text-xs"
                                            />
                                        </div>
                                        <div className="space-y-2 text-left">
                                            <Label className="text-[10px] font-bold text-text-muted">Daily Start Time</Label>
                                            <Input 
                                                disabled={isReadOnly}
                                                placeholder="e.g. 9:00 AM EDT"
                                                value={editedProject.startTime || ''} 
                                                onChange={e => setEditedProject({...editedProject, startTime: e.target.value})}
                                                className="bg-bg-primary h-10 text-xs"
                                            />
                                        </div>
                                    </div>
                                    <div className="space-y-2 text-left">
                                        <Label className="text-[10px] font-bold text-text-muted">Estimated Project Duration</Label>
                                        <div className="relative">
                                            <Timer className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-muted" />
                                            <Input 
                                                disabled={isReadOnly}
                                                placeholder="e.g. 3 weeks"
                                                value={editedProject.estimatedDuration || ''} 
                                                onChange={e => setEditedProject({...editedProject, estimatedDuration: e.target.value})}
                                                className="bg-bg-primary h-10 text-xs pl-10"
                                            />
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <div className="space-y-6">
                                <h3 className="text-[10px] font-bold text-text-green uppercase tracking-wider flex items-center gap-2 border-b border-border-sub pb-2 text-left">
                                    <DollarSign size={12}/> Project Economics
                                </h3>
                                <div className="grid grid-cols-2 gap-4">
                                    <div className="space-y-2 text-left">
                                        <Label className="text-[10px] font-bold text-text-muted">Project Budget ($)</Label>
                                        <Input 
                                            disabled={isReadOnly}
                                            type="number"
                                            value={editedProject.projectBudget || 0} 
                                            onChange={e => setEditedProject({...editedProject, projectBudget: parseFloat(e.target.value) || 0})}
                                            className="bg-bg-primary h-10 text-xs font-mono"
                                        />
                                    </div>
                                    <div className="space-y-2 text-left">
                                        <Label className="text-[10px] font-bold text-text-muted">Allocated Hours</Label>
                                        <Input 
                                            disabled={isReadOnly}
                                            type="number"
                                            value={editedProject.estimatedHours || 0} 
                                            onChange={e => setEditedProject({...editedProject, estimatedHours: parseFloat(e.target.value) || 0})}
                                            className="bg-bg-primary h-10 text-xs font-mono"
                                        />
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <DialogFooter className="bg-bg-tertiary/50 p-6 border-t border-border-default flex flex-row items-center justify-end gap-3">
                        <Button variant="outline" onClick={() => setIsEditOpen(false)} className="h-11 px-8 uppercase font-bold text-[10px] tracking-wider">
                            {isReadOnly ? 'Close' : 'Discard'}
                        </Button>
                        {isReadOnly ? (
                            <Button variant="outline" className="h-11 bg-green-dim border-green-border text-text-green hover:bg-green-dim/80 text-[10px] uppercase font-bold tracking-wider pointer-events-none">
                                <FileCheck size={16} className="mr-2"/> Project Archived
                            </Button>
                        ) : (
                            <Button onClick={handleSaveEdit} className="h-11 px-12 bg-brand-red hover:bg-brand-red-hover uppercase font-bold text-[10px] tracking-wider text-white">
                                <Check size={16} className="mr-2"/> Save changes
                            </Button>
                        )}
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
