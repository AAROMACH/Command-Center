
'use client';

import { useState } from 'react';
import type { Project, Technician, ProjectTeamMember } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Plus, Trash2, Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { db } from '@/lib/firebase';
import { doc, runTransaction } from 'firebase/firestore';
import { useToast } from '@/hooks/use-toast';
import { isAssignableTechnician } from '@/lib/utils';
import { crewFields } from '@/lib/project-access';
import { readProjectSchedule, inheritProjectDates, projectScheduleFromWindows, projectScheduleEntries } from '@/lib/project-schedule';
import { NotificationService } from '@/lib/notification-service';

type ManageTeamDialogProps = {
    isOpen: boolean;
    setIsOpen: (open: boolean) => void;
    project: Project;
    allTechnicians: Technician[];
};

const ROLES = [
    'Project Manager',
    'Project Lead',
    'Assist Tech',
    'Cabling Tech',
    'Fiber Tech',
    'Network Tech',
    'Apprentice',
];

export function ManageTeamDialog({ isOpen, setIsOpen, project, allTechnicians }: ManageTeamDialogProps) {
    const [team, setTeam] = useState<ProjectTeamMember[]>(project.team || []);
    const [newTechId, setNewTechId] = useState('');
    const [newTechRole, setNewTechRole] = useState('');
    const [searchQuery, setSearchQuery] = useState("");
    const { toast } = useToast();

    const getTechnician = (id: string) => allTechnicians.find(t => t.id === id);

    const availableTechnicians = allTechnicians.filter(
        (tech) => isAssignableTechnician(tech) && !team.some((member) => member.techId === tech.id)
    );

    const filteredTechnicians = availableTechnicians.filter((tech) =>
        (tech.name || '').toLowerCase().includes(searchQuery.toLowerCase())
    );

    const handleRoleChange = (techId: string, newRole: string) => {
        setTeam(currentTeam => 
            currentTeam.map(member => 
                member.techId === techId ? { ...member, role: newRole } : member
            )
        );
    };

    const handleRemoveTech = (techId: string) => {
        setTeam(currentTeam => 
            currentTeam.filter(member => member.techId !== techId)
        );
    };

    const handleAddTech = () => {
        if (newTechId && newTechRole) {
            setTeam(currentTeam => [...currentTeam, { techId: newTechId, role: newTechRole }]);
            setNewTechId('');
            setNewTechRole('');
            setSearchQuery('');
        }
    };

    const handleSaveChanges = async () => {
        try {
            const docRef = doc(db, 'projects', project.id);
            // Keep the crew ids / named lead the security rules read in step.
            const { before: savedBefore, after: savedAfter } = await runTransaction(db, async transaction => {
                const snapshot = await transaction.get(docRef);
                if (!snapshot.exists()) throw new Error('Project no longer exists.');
                const live = { ...snapshot.data(), id: snapshot.id } as Project;
                const nextIds = new Set(team.map(member => member.techId));
                const schedule = readProjectSchedule(live);
                const removed = Object.keys(schedule.technicianDates).filter(id => !nextIds.has(id));
                const updatedSchedule = schedule.windows
                    ? projectScheduleFromWindows(schedule.windows.map(w => ({ ...w, technicianIds: w.technicianIds === null ? null : w.technicianIds.filter(id => nextIds.has(id)) })), [...nextIds])
                    : inheritProjectDates(schedule, removed);
                const patch = {
                    team, ...crewFields(team),
                    ...(live.projectSchedule && (schedule.windows || removed.length) ? { projectSchedule: updatedSchedule } : {}),
                };
                transaction.update(docRef, patch);
                return { before: live, after: { ...live, ...patch } };
            });
            NotificationService.notifyProjectManagers(project.id, 'Crew updated', `${project.name} crew is now ${team.length} ${team.length === 1 ? 'person' : 'people'}.`);
            const before = new Set((savedBefore.team || []).map(m => m.techId));
            const alerts = await Promise.allSettled(team.filter(m => !before.has(m.techId)).map(m => {
                const windows = projectScheduleEntries([savedAfter], m.techId);
                const dates = windows.map(w => w.date === w.endDate ? w.date : `${w.date} through ${w.endDate}`).join(', ');
                return NotificationService.notifyProjectSchedule(m.techId, project.id, 'Added to a project',
                    `You're on the crew for ${project.name}${project.location ? ` (${project.location})` : ''} as ${m.role}.${dates ? ' Scheduled: ' + dates + '.' : ' No dates assigned yet.'}`,
                );
            }));
            const now = new Set(team.map(m => m.techId));
            (savedBefore.team || []).filter(m => !now.has(m.techId)).forEach(m => NotificationService.notify(m.techId,
                'Removed from a project', `You're no longer on the crew for ${project.name}.`, undefined, { portal: 'tech' }));
            const failed = alerts.filter(alert => alert.status === 'rejected').length;
            toast({ title: 'Crew updated', description: failed ? `Crew saved, but ${failed} new-crew alert(s) could not be confirmed. Contact the affected crew.` : 'Crew list saved.', ...(failed ? { variant: 'destructive' as const } : {}) });
            setIsOpen(false);
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Save failed', description: e.message });
        }
    };
    
    const handleOpenChange = (open: boolean) => {
        if (!open) {
            setTeam(project.team || []);
            setSearchQuery('');
            setNewTechId('');
            setNewTechRole('');
        }
        setIsOpen(open);
    }

    return (
        <Dialog open={isOpen} onOpenChange={handleOpenChange}>
            <DialogContent className="sm:max-w-[525px] bg-bg-elevated border-border-default shadow-2xl">
                <DialogHeader>
                    <DialogTitle className="page-title text-xl text-left font-bold">Manage Project Team</DialogTitle>
                </DialogHeader>
                <div className="py-4 space-y-6">
                    <div>
                        <h3 className="text-[10px] font-bold uppercase tracking-wider text-text-muted mb-2 text-left">Current Team</h3>
                        <div className="space-y-2">
                            {team.map(member => {
                                const tech = getTechnician(member.techId);
                                if (!tech) return null;
                                return (
                                    <div key={member.techId} className="flex items-center gap-3 p-2 rounded-md bg-bg-primary border border-border-sub">
                                        <Avatar className="h-8 w-8 border border-border-sub"><AvatarImage src={tech.avatarUrl} /><AvatarFallback>{(tech.name || 'U').charAt(0)}</AvatarFallback></Avatar>
                                        <div className="flex-1 font-bold text-xs text-text-primary truncate text-left">{tech.name}</div>
                                        <Select value={member.role} onValueChange={(value) => handleRoleChange(member.techId, value)}>
                                            <SelectTrigger aria-label="Role" className="w-[150px] bg-bg-secondary border-border-sub h-8 text-[10px] font-bold">
                                                <SelectValue placeholder="Select role" />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {ROLES.map(role => <SelectItem key={role} value={role} className="text-xs font-bold">{role}</SelectItem>)}
                                            </SelectContent>
                                        </Select>
                                        <button aria-label="Remove from crew" onClick={() => handleRemoveTech(member.techId)} className="p-1.5 text-text-muted hover:text-text-red transition-colors">
                                            <Trash2 size={16} />
                                        </button>
                                    </div>
                                )
                            })}
                            {team.length === 0 && (
                                <div className="p-8 text-center border border-dashed border-border-sub rounded-md">
                                    <p className="text-[10px] font-bold text-text-muted ">No personnel assigned</p>
                                </div>
                            )}
                        </div>
                    </div>
                     <div>
                        <h3 className="text-[10px] font-bold uppercase tracking-wider text-text-muted mb-2 text-left">Add Technician</h3>
                        <div className="flex items-center gap-2">
                             <Select value={newTechId} onValueChange={setNewTechId}>
                                <SelectTrigger aria-label="Technician to add" className="flex-1 bg-bg-secondary border-border-sub h-9 text-[10px] font-bold">
                                    <SelectValue placeholder="Select technician…" />
                                </SelectTrigger>
                                <SelectContent>
                                     <div className="p-2">
                                        <div className="relative">
                                            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-muted" />
                                            <Input 
                                                placeholder="Search technicians…"
                                                className="w-full h-8 pl-8 bg-bg-primary border-border-sub text-[10px] font-bold"
                                                value={searchQuery}
                                                onChange={e => setSearchQuery(e.target.value)}
                                                onKeyDown={(e) => e.stopPropagation()}
                                            />
                                        </div>
                                    </div>
                                    <ScrollArea className="h-[150px]">
                                        <div className="p-1">
                                            {filteredTechnicians.length > 0 ? filteredTechnicians.map(tech => (
                                                <SelectItem key={tech.id} value={tech.id} className="text-[10px] font-bold">
                                                    <div className="flex items-center gap-2">
                                                        <Avatar className="h-5 w-5 border border-border-sub"><AvatarImage src={tech.avatarUrl} /><AvatarFallback>{(tech.name || 'U').charAt(0)}</AvatarFallback></Avatar>
                                                        <span>{tech.name}</span>
                                                    </div>
                                                </SelectItem>
                                            )) : (
                                                <div className="text-center text-[10px] font-bold text-text-muted p-4">No technicians found</div>
                                            )}
                                        </div>
                                    </ScrollArea>
                                </SelectContent>
                            </Select>
                             <Select value={newTechRole} onValueChange={setNewTechRole}>
                                <SelectTrigger aria-label="Role for the new technician" className="w-[150px] bg-bg-secondary border-border-sub h-9 text-[10px] font-bold">
                                    <SelectValue placeholder="Select role" />
                                </SelectTrigger>
                                <SelectContent>
                                    {ROLES.map(role => <SelectItem key={role} value={role} className="text-xs font-bold">{role}</SelectItem>)}
                                </SelectContent>
                            </Select>
                            <Button aria-label="Add technician" size="icon" className="h-9 w-9 shrink-0 bg-brand-red hover:bg-brand-red-hover text-white" onClick={handleAddTech} disabled={!newTechId || !newTechRole}>
                                <Plus size={16} />
                            </Button>
                        </div>
                    </div>
                </div>
                <DialogFooter className="bg-bg-tertiary/30 -mx-6 -mb-6 p-6 border-t border-border-default">
                    <Button variant="outline" onClick={() => handleOpenChange(false)}>Cancel</Button>
                    <Button onClick={handleSaveChanges} className="bg-brand-red hover:bg-brand-red-hover px-10 text-white">Save Team Updates</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
