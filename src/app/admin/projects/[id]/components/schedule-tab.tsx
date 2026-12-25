'use client';

import { useEffect, useMemo, useState } from 'react';
import { doc, runTransaction } from 'firebase/firestore';
import { CalendarDays } from 'lucide-react';
import { db } from '@/lib/firebase';
import { Button } from '@/components/ui/button';
import { ProjectWindowEditor } from '@/components/project-window-editor';
import { useToast } from '@/hooks/use-toast';
import { NotificationService } from '@/lib/notification-service';
import type { Project, Technician } from '@/lib/types';
import {
  type ProjectScheduleWindow, changedProjectAttendance, editableProjectWindows, groupProjectDates,
  projectCrewIds, projectScheduleFromWindows, readProjectSchedule, scheduleSignature, validateProjectWindows,
} from '@/lib/project-schedule';
import { formatClock } from '@/lib/time-on-site';

export function ScheduleTab({ project, technicians, readOnly }: {
  project: Project; technicians: Technician[]; readOnly: boolean;
}) {
  const { toast } = useToast();
  const crew = useMemo(() => projectCrewIds(project), [project]);
  const signature = scheduleSignature(project);
  const [baseline, setBaseline] = useState(signature);
  const [draft, setDraft] = useState<ProjectScheduleWindow[]>(() => editableProjectWindows(readProjectSchedule(project), crew));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const stale = signature !== baseline;
  const locked = readOnly || saving || stale;
  const validation = validateProjectWindows(draft, crew);
  useEffect(() => {
    if (!dirty && !saving) {
      setDraft(editableProjectWindows(readProjectSchedule(project), crew));
      setBaseline(signature);
    }
  }, [signature, dirty, saving, project, crew]);

  function reset() {
    setDraft(editableProjectWindows(readProjectSchedule(project), crew));
    setBaseline(signature);
    setDirty(false);
  }

  async function save() {
    if (locked || !dirty || validation) return;
    setSaving(true);
    try {
      const { before, after } = await runTransaction(db, async transaction => {
        const ref = doc(db, 'projects', project.id);
        const snapshot = await transaction.get(ref);
        if (!snapshot.exists()) throw new Error('Project no longer exists.');
        const live = { ...snapshot.data(), id: snapshot.id } as Project;
        if (live.status === 'completed' || scheduleSignature(live) !== baseline)
          throw new Error('The project or schedule changed. Reload its saved dates and try again.');
        const schedule = projectScheduleFromWindows(draft, projectCrewIds(live));
        transaction.update(ref, { projectSchedule: schedule });
        return { before: live, after: { ...live, projectSchedule: schedule } };
      });
      setBaseline(scheduleSignature(after));
      setDirty(false);
      // Only alert affected crew after the transaction commits; an unchanged
      // legacy-to-window conversion, retry, or reordering does not send alerts.
      const label = (dates: string[]) => groupProjectDates(dates).map(w => w.startDate === w.endDate ? w.startDate : `${w.startDate} through ${w.endDate}`).join(', ');
      const alerts = await Promise.allSettled(changedProjectAttendance(before, after).map(change => NotificationService.notifyProjectSchedule(
        change.techId, project.id, 'Project schedule updated',
        `${project.name}: ${[change.added.length ? 'Scheduled ' + label(change.added) : '', change.removed.length ? 'Removed ' + label(change.removed) : ''].filter(Boolean).join('. ')}.`,
      )));
      const failed = alerts.filter(alert => alert.status === 'rejected').length;
      toast({ title: 'Schedule saved', description: failed ? `The windows are saved, but ${failed} schedule alert(s) could not be confirmed. Contact the affected crew.` : 'Technicians see their windows in My schedule and My jobs.', ...(failed ? { variant: 'destructive' as const } : {}) });
    } catch (error) {
      toast({ title: 'Schedule not saved', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' });
    } finally { setSaving(false); }
  }

  return <div className="space-y-4">
    <section className="rounded-xl border border-border-main bg-bg-secondary p-4 space-y-3">
      <h2 className="text-sm font-semibold flex items-center gap-2"><CalendarDays size={16} className="text-brand-red"/> Scheduled project windows</h2>
      <p className="text-xs text-text-muted">One assignment per date window, including the last day. Select the technicians returning for each round. Create separate windows for breaks or different crews; no work orders or time logs are created.</p>
      <ProjectWindowEditor windows={draft} crew={crew} nameOf={id => technicians.find(t => t.id === id)?.name || id} disabled={locked}
        onChange={windows => { setDraft(windows); setDirty(true); }}/>
      {project.startTime && <p className="text-xs text-text-muted">Daily start time: {formatClock(project.startTime)} (from Edit project)</p>}
      {project.status !== 'active' && <p className="text-xs text-accent-gold">Upcoming windows appear on technician schedules only while the project is active.</p>}
      {validation && <p role="alert" className="text-xs text-text-red">{validation}</p>}
    </section>
    {stale && dirty && <p role="alert" className="text-sm text-text-red">Someone changed this schedule or crew. Reload saved windows before editing again.</p>}
    {!readOnly && <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" variant="outline" disabled={saving || (!dirty && !stale)} onClick={reset}>Reload saved schedule</Button>
      <Button type="button" disabled={locked || !dirty || !!validation} onClick={save}>{saving ? 'Saving…' : 'Save schedule'}</Button>
    </div>}
  </div>;
}
