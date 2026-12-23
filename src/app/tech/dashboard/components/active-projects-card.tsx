'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { FolderKanban, ChevronLeft, ChevronRight, MapPin } from 'lucide-react';
import { Progress } from '@/components/ui/progress';
import { Button } from '@/components/ui/button';
import { useDirectory } from '@/hooks/use-directory';
import { projectLead } from '@/components/project-views';
import { useProjectToday } from '@/hooks/use-project-today';
import { projectWindowTiming, projectCrewIds, projectProgress, type ProjectScheduleEntry } from '@/lib/project-schedule';
import { projectWindowLabel } from '@/components/scheduled-project-card';
import type { Project } from '@/lib/types';

/** A compact progress view, not another list of daily assignments. */
export function ActiveProjectsCard({ techId, projects, entries, loading, error }: {
    techId: string | null; projects: Project[]; entries: ProjectScheduleEntry[]; loading?: boolean; error?: boolean;
}) {
    const people = useDirectory();
    const today = useProjectToday();
    const mine = useMemo(() => techId
        ? projects.filter(p => p.status === 'active' && projectCrewIds(p).includes(techId)).sort((a,b) => (a.name || a.id).localeCompare(b.name || b.id))
        : [], [projects, techId]);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const index = Math.max(0, mine.findIndex(p => p.id === selectedId));
    const selected = mine[index];
    useEffect(() => { if (selected && selectedId !== selected.id) setSelectedId(selected.id); }, [selected, selectedId]);
    const progress = selected ? projectProgress(selected) : null;
    const next = selected ? entries.filter(e => e.projectId === selected.id && e.endDate >= today).sort((a,b) => a.date.localeCompare(b.date))[0] : null;

    return <section className="rounded-xl border border-border-main bg-bg-secondary">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border-sub">
            <p className="text-[13px] font-semibold text-text-primary flex items-center gap-2"><FolderKanban size={15}/> Active projects <span className="text-[11px] text-text-muted font-normal">{mine.length}</span></p>
            <Link href="/tech/projects" className="text-[12px] text-text-muted hover:text-text-primary">All</Link>
        </div>
        {error ? <p role="alert" className="p-4 text-xs text-text-red">Projects could not load. Refresh to retry.</p> : loading ? <p className="p-4 text-xs text-text-muted">Loading projects…</p> : !selected || !progress ? <p className="p-4 text-xs text-text-muted">No active projects assigned.</p> :
        <div className="p-4 space-y-3">
            {mine.length > 1 && <div className="flex justify-between items-center">
                <Button type="button" size="sm" variant="outline" aria-label="Previous project" disabled={index === 0} onClick={() => setSelectedId(mine[index-1].id)}><ChevronLeft size={15}/></Button>
                <span className="text-xs text-text-muted" aria-live="polite">Project {index + 1} of {mine.length}</span>
                <Button type="button" size="sm" variant="outline" aria-label="Next project" disabled={index === mine.length - 1} onClick={() => setSelectedId(mine[index+1].id)}><ChevronRight size={15}/></Button>
            </div>}
            <div>
                <Link href={`/tech/projects/${encodeURIComponent(selected.id)}`} className="text-[14px] font-semibold text-text-primary hover:underline break-words">{selected.name || selected.id}</Link>
                <p className="text-xs text-text-muted break-words">{selected.client}</p>
                {selected.location && <p className="text-xs text-text-muted flex gap-1 items-center"><MapPin size={12}/>{selected.location}</p>}
                <p className="text-xs text-text-muted">Lead: {projectLead(selected, people)?.name || 'Unassigned'}</p>
            </div>
            <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs"><span className="text-text-muted">Task progress</span><span className="font-semibold">{progress.completedTasks}/{progress.totalTasks}</span></div>
                <Progress value={progress.percent} aria-label="Project task completion"/>
                <div className="flex justify-between text-xs text-text-muted"><span>{progress.remainingTasks} tasks left</span><span>{progress.percent}%</span></div>
            </div>
            <div className="rounded-lg bg-bg-primary p-2.5 border border-border-sub space-y-1">
                <p className="text-[11px] text-text-muted">Current milestone</p>
                <p className="text-[13px] font-semibold">{progress.currentPhase?.name || (progress.totalPhases && progress.completedPhases === progress.totalPhases ? 'All milestones complete' : 'No milestones defined')}</p>
                <p className="text-xs text-text-muted">{progress.completedPhases}/{progress.totalPhases} milestones complete · {progress.totalPhases-progress.completedPhases} left</p>
            </div>
            <div className="text-xs text-text-secondary">
                {next ? <><p className="font-semibold">{projectWindowTiming(next,today).label}</p><p>{projectWindowLabel(next)}</p></> : 'No upcoming window assigned to you.'}
            </div>
            <Button asChild variant="outline" size="sm" className="w-full"><Link href={`/tech/projects/${encodeURIComponent(selected.id)}`}>Open project</Link></Button>
        </div>}
    </section>;
}
