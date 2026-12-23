'use client';

import Link from 'next/link';
import { CalendarDays, Clock, MapPin, FolderKanban } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import type { ProjectScheduleEntry } from '@/lib/project-schedule';
import { Button } from '@/components/ui/button';

export function ScheduledProjectCard({ entry }: { entry: ProjectScheduleEntry }) {
  const today = format(new Date(), 'yyyy-MM-dd') === entry.date;
  const href = `/tech/projects/${encodeURIComponent(entry.projectId)}`;
  return <article className="rounded-xl border border-border-main bg-bg-secondary p-3 space-y-2">
    <div className="flex items-start gap-2">
      <FolderKanban size={16} className="shrink-0 text-brand-blue mt-0.5"/>
      <div className="min-w-0 flex-1">
        <p className="text-[10px] text-text-muted uppercase font-medium">Project · Scheduled</p>
        <Link href={href} className="text-sm font-semibold text-text-primary hover:underline break-words">{entry.name}</Link>
        <p className="text-xs text-text-muted break-words">{entry.client}</p>
      </div>
    </div>
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-text-secondary">
      <span className="flex items-center gap-1"><CalendarDays size={13}/>{format(parseISO(entry.date), 'EEE, MMM d, yyyy')}</span>
      {entry.time && <span className="flex items-center gap-1"><Clock size={13}/>{entry.time}</span>}
      {entry.location && <span className="flex items-center gap-1"><MapPin size={13}/>{entry.location}</span>}
    </div>
    <Button asChild size="sm" variant={today ? 'default' : 'outline'} className="w-full sm:w-auto">
      <Link href={today ? href + '?tab=timesheets' : href}>{today ? 'Check in / timesheet' : 'Open project'}</Link>
    </Button>
  </article>;
}
