'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { format, parseISO } from 'date-fns';
import { Plus, X } from 'lucide-react';
import { normalizeProjectDates } from '@/lib/project-schedule';

export function ProjectDatePicker({ dates, onChange, label, disabled = false }: {
  dates: string[]; onChange: (dates: string[]) => void; label: string; disabled?: boolean;
}) {
  const [date, setDate] = useState('');
  const id = useId();
  const add = () => {
    if (!normalizeProjectDates([date]).length) return;
    onChange(normalizeProjectDates([...dates, date]));
    setDate('');
  };
  return <div className="space-y-2">
    <label htmlFor={id} className="text-xs font-medium text-text-secondary">{label}</label>
    <div className="flex flex-wrap items-center gap-2">
      <Input id={id} type="date" className="w-auto min-w-0 flex-1 sm:flex-none bg-bg-primary" value={date}
        disabled={disabled} onChange={e => setDate(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
      <Button type="button" variant="outline" disabled={disabled || !date} onClick={add}><Plus size={14} className="mr-1"/> Add date</Button>
    </div>
    <div className="flex flex-wrap gap-2">
      {dates.map(d => <span key={d} className="inline-flex items-center rounded-md border border-border-main bg-bg-tertiary px-2 py-1 text-xs">
        {format(parseISO(d), 'EEE, MMM d, yyyy')}
        {!disabled && <button type="button" className="ml-1 p-1 hover:text-text-red" aria-label={`Remove ${label} ${d}`} onClick={() => onChange(dates.filter(v => v !== d))}><X size={14}/></button>}
      </span>)}
      {!dates.length && <span className="text-xs text-text-muted">No dates selected.</span>}
    </div>
  </div>;
}
