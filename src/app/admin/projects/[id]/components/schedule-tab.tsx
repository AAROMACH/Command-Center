'use client';

import { useEffect, useMemo, useState } from 'react';
import { doc, runTransaction } from 'firebase/firestore';
import { CalendarDays, Users } from 'lucide-react';
import { db } from '@/lib/firebase';
import { Button } from '@/components/ui/button';
import { ProjectDatePicker } from '@/components/project-date-picker';
import { useToast } from '@/hooks/use-toast';
import type { Project, Technician } from '@/lib/types';
import {
  type ProjectSchedule, datesForTechnician, inheritProjectDates, normalizeProjectDates,
  projectCrewIds, readProjectSchedule, scheduleSignature, withScheduleOverride,
} from '@/lib/project-schedule';

export function ScheduleTab({ project, technicians, readOnly }: {
  project: Project; technicians: Technician[]; readOnly: boolean;
}) {
  const { toast } = useToast();
  const crew = useMemo(() => projectCrewIds(project), [project]);
  const signature = scheduleSignature(project);
  const [baseline, setBaseline] = useState(signature);
  const [draft, setDraft] = useState<ProjectSchedule>(() => readProjectSchedule(project));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const stale = signature !== baseline;
  const selection = selected.filter(id => crew.includes(id));
  const locked = readOnly || saving || stale;
  useEffect(() => {
    if (!dirty && !saving) {
      setDraft(readProjectSchedule(project));
      setBaseline(signature);
    }
  }, [signature, dirty, saving, project]);

  function change(value: ProjectSchedule) {
    setDraft(value);
    setDirty(true);
  }

  function reset() {
    setDraft(readProjectSchedule(project));
    setBaseline(signature);
    setDirty(false);
  }

  async function save() {
    if (locked || !dirty) return;
    setSaving(true);
    try {
      await runTransaction(db, async transaction => {
        const ref = doc(db, 'projects', project.id);
        const snapshot = await transaction.get(ref);
        if (!snapshot.exists()) throw new Error('Project no longer exists.');
        const live = { ...snapshot.data(), id: snapshot.id } as Project;
        if (live.status === 'completed' || scheduleSignature(live) !== baseline)
          throw new Error('The project or schedule changed. Reload its saved dates and try again.');
        const schedule: ProjectSchedule = {
          dates: normalizeProjectDates(draft.dates),
          technicianDates: Object.fromEntries(crew.filter(id => Object.hasOwn(draft.technicianDates, id))
            .map(id => [id, normalizeProjectDates(draft.technicianDates[id])])),
        };
        transaction.update(ref, { projectSchedule: schedule });
      });
      setDirty(false);
      toast({ title: 'Schedule saved', description: 'Assigned technicians receive their dates in My schedule and My jobs.' });
    } catch (error) {
      toast({ title: 'Schedule not saved', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' });
    } finally { setSaving(false); }
  }

  const nameOf = (id: string) => technicians.find(t => t.id === id)?.name || id;
  return <div className="space-y-4">
    <section className="rounded-xl border border-border-main bg-bg-secondary p-4 space-y-3">
      <h2 className="text-sm font-semibold flex items-center gap-2"><CalendarDays size={16} className="text-brand-red"/> Project dates</h2>
      <p className="text-xs text-text-muted">Add the actual days the crew is expected on site. Every assigned technician inherits these dates unless you customize their schedule. This does not create a work order or a time log.</p>
      <ProjectDatePicker label="Project work dates" dates={draft.dates} disabled={locked} onChange={dates => change({ ...draft, dates })}/>
      {project.startTime && <p className="text-xs text-text-muted">Daily start time: {project.startTime} (from Edit project)</p>}
      {project.status !== 'active' && <p className="text-xs text-accent-gold">Dates appear on technician schedules only while the project is active.</p>}
    </section>
    <section className="rounded-xl border border-border-main bg-bg-secondary p-4 space-y-4">
      <h2 className="text-sm font-semibold flex items-center gap-2"><Users size={16} className="text-brand-red"/> Technician schedules</h2>
      {!crew.length ? <p className="text-xs text-text-muted">Assign crew in Overview → Manage team to schedule them.</p> : <>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" disabled={locked} onClick={() => setSelected(selection.length === crew.length ? [] : crew)}>
            {selection.length === crew.length ? 'Deselect all' : 'Select all'}
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={locked || !selection.length}
            onClick={() => change(inheritProjectDates(draft, selection))}>Use project dates for selected</Button>
          <Button type="button" variant="outline" size="sm" disabled={locked || !selection.length}
            onClick={() => change(selection.reduce((next, id) => withScheduleOverride(next, id, []), draft))}>Clear selected dates</Button>
          <span className="text-xs text-text-muted">{selection.length} selected</span>
        </div>
        <div className="divide-y divide-border-sub">
          {crew.map(id => {
            const own = Object.hasOwn(draft.technicianDates, id);
            const dates = datesForTechnician(draft, id);
            return <div className="py-3 space-y-2" key={id}>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 text-sm font-medium flex-1 min-w-0">
                  <input type="checkbox" checked={selection.includes(id)} disabled={locked}
                    onChange={e => setSelected(e.target.checked ? [...selection, id] : selection.filter(v => v !== id))}/>
                  {nameOf(id)}
                </label>
                <span className="text-xs text-text-muted">{own ? 'Custom dates' : 'Inherits project dates'} · {dates.length} day{dates.length !== 1 ? 's' : ''}</span>
                {own && <Button type="button" size="sm" variant="ghost" disabled={locked} onClick={() => change(inheritProjectDates(draft, [id]))}>Reset</Button>}
              </div>
              <ProjectDatePicker label={`${nameOf(id)} work dates`} dates={dates} disabled={locked}
                onChange={next => change(withScheduleOverride(draft, id, next))}/>
            </div>;
          })}
        </div>
      </>}
    </section>
    {stale && dirty && <p role="alert" className="text-sm text-text-red">Someone changed this schedule or crew. Reload saved dates before editing again.</p>}
    {!readOnly && <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" variant="outline" disabled={saving || (!dirty && !stale)} onClick={reset}>Reload saved dates</Button>
      <Button type="button" disabled={locked || !dirty} onClick={save}>{saving ? 'Saving…' : 'Save schedule'}</Button>
    </div>}
  </div>;
}
