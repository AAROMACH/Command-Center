'use client';

import Link from 'next/link';
import { CalendarDays, Clock, MapPin, FolderKanban } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { projectDateKey, projectWindowTiming, type ProjectScheduleEntry } from '@/lib/project-schedule';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

export function projectWindowLabel(entry: ProjectScheduleEntry) {
  const start = format(parseISO(entry.date), 'MMM d, yyyy');
  return entry.date === entry.endDate ? start : `${start} – ${format(parseISO(entry.endDate), 'MMM d, yyyy')}`;
}
export function ProjectWindowBadge({ entry, today = projectDateKey() }: { entry: ProjectScheduleEntry; today?: string }) {
  const timing = projectWindowTiming(entry, today);
  return <span className="inline-flex flex-wrap items-center gap-1.5">
    <Badge variant="outline" className="text-brand-blue border-brand-blue/40"><FolderKanban size={12} className="mr-1"/> Project</Badge>
    <Badge variant="outline" className={timing.kind === 'active' ? 'text-text-green border-text-green/40' : timing.kind === 'upcoming' ? 'text-accent-gold border-accent-gold/40' : 'text-text-muted'}>{timing.label}</Badge>
  </span>;
}

export function ProjectWindowAction({ entry, today = projectDateKey() }: { entry: ProjectScheduleEntry; today?: string }) {
  const active = projectWindowTiming(entry, today).kind === 'active';
  const href = `/tech/projects/${encodeURIComponent(entry.projectId)}`;
  return <Button asChild size="sm" variant={active ? 'default' : 'outline'} className="h-9">
    <Link href={active ? href + '?tab=timesheets' : href}>{active ? 'Check in / timesheet' : 'Open project'}</Link>
  </Button>;
}

export function ScheduledProjectCard({ entry, today = projectDateKey() }: { entry: ProjectScheduleEntry; today?: string }) {
  return <article className="rounded-xl border border-border-main bg-bg-secondary p-4 shadow-sm space-y-3">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0 flex-1 basis-full sm:basis-0">
        <span className="cell-id">{entry.projectId.toUpperCase()}</span>
        <Link href={`/tech/projects/${encodeURIComponent(entry.projectId)}`} className="block mt-1 text-[14px] font-semibold leading-snug text-text-primary hover:underline break-words">{entry.name}</Link>
        <p className="text-[12px] text-text-muted break-words">{entry.client}</p>
      </div>
      <ProjectWindowBadge entry={entry} today={today}/>
    </div>
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-text-secondary">
      <span className="flex items-center gap-1"><CalendarDays size={13}/>{projectWindowLabel(entry)}</span>
      {entry.time && <span className="flex items-center gap-1"><Clock size={13}/>{entry.time}</span>}
      {entry.location && <span className="flex items-center gap-1"><MapPin size={13}/>{entry.location}</span>}
    </div>
    <ProjectWindowAction entry={entry} today={today}/>
  </article>;
}

export function ScheduledProjectRow({ entry, today = projectDateKey() }: { entry: ProjectScheduleEntry; today?: string }) {
  return <tr className="hover:bg-bg-tertiary transition-colors">
    <td><div className="flex flex-col items-center gap-1"><span className="cell-id">{entry.projectId.toUpperCase()}</span><ProjectWindowBadge entry={entry} today={today}/></div></td>
    <td className="text-center"><Link href={`/tech/projects/${encodeURIComponent(entry.projectId)}`} className="text-[13px] font-semibold hover:underline">{entry.name}</Link><p className="text-[12px] text-text-muted">{entry.client}</p></td>
    <td className="text-center text-xs text-text-secondary">{entry.location}</td>
    <td className="text-center text-xs text-text-secondary">{projectWindowLabel(entry)}{entry.time && <p>{entry.time}</p>}</td>
    <td className="text-center"><ProjectWindowAction entry={entry} today={today}/></td>
  </tr>;
}
