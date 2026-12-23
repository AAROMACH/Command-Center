'use client';
import { Plus, Trash2, Users, CalendarDays } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { projectDateKey, windowCrew, type ProjectScheduleWindow } from '@/lib/project-schedule';

export function ProjectWindowEditor({ windows, crew, nameOf, onChange, disabled = false }: {
  windows: ProjectScheduleWindow[];
  crew: readonly string[];
  nameOf: (id: string) => string;
  onChange: (value: ProjectScheduleWindow[]) => void;
  disabled?: boolean;
}) {
  const update = (id: string, patch: Partial<ProjectScheduleWindow>) => onChange(windows.map(w => w.id === id ? { ...w, ...patch } : w));
  return <div className="space-y-3">
    {windows.map((w, i) => {
      const selected = windowCrew(w, crew);
      return <section key={w.id} className="rounded-lg border border-border-main bg-bg-primary p-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-semibold"><CalendarDays size={15}/> Round {i + 1}</p>
          <Button type="button" aria-label={`Remove round ${i + 1}`} variant="ghost" size="sm" disabled={disabled} onClick={() => onChange(windows.filter(x => x.id !== w.id))}><Trash2 size={15}/></Button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className="text-xs text-text-muted space-y-1">From<Input aria-label={`Round ${i+1} start date`} type="date" value={w.startDate} disabled={disabled} onChange={e => update(w.id, { startDate: e.target.value })}/></label>
          <label className="text-xs text-text-muted space-y-1">Through (inclusive)<Input aria-label={`Round ${i+1} end date`} type="date" value={w.endDate} min={w.startDate} disabled={disabled} onChange={e => update(w.id, { endDate: e.target.value })}/></label>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <span className="text-xs font-medium text-text-secondary flex items-center gap-1"><Users size={13}/> {w.technicianIds === null ? 'All crew (including future additions)' : `${selected.length} selected`}</span>
          {!!crew.length && <>
            <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => update(w.id, { technicianIds: null })}>Select all</Button>
            <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => update(w.id, { technicianIds: [] })}>Clear</Button>
          </>}
        </div>
        {!!crew.length ? <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {crew.map(id => <label key={id} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={selected.includes(id)} disabled={disabled} onChange={e => update(w.id, { technicianIds: e.target.checked ? [...selected,id] : selected.filter(x => x !== id) })}/>{nameOf(id)}</label>)}
        </div> : <p className="text-xs text-text-muted">Add crew in Manage team; all-crew windows will include them.</p>}
      </section>;
    })}
    <Button type="button" variant="outline" disabled={disabled || windows.length >= 100} onClick={() => {
      const date = projectDateKey();
      onChange([...windows, { id: crypto.randomUUID(), startDate: date, endDate: date, technicianIds: null }]);
    }}><Plus size={15} className="mr-1"/> Add date window</Button>
  </div>;
}
