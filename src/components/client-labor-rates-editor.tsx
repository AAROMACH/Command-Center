'use client';

import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { blankClientLaborRate, type ClientLaborRate } from '@/lib/client-labor-rates';

/**
 * A client's labor rate card — what we charge THEM, which is not what we pay
 * the tech. The first row is the default a new job for them starts on, so
 * order matters and the list is reorderable by moving the row up.
 */
export function ClientLaborRatesEditor({ rows, onChange, error }: {
  rows: ClientLaborRate[];
  onChange: (rows: ClientLaborRate[]) => void;
  error?: string | null;
}) {
  const set = (i: number, patch: Partial<ClientLaborRate>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const remove = (i: number) => onChange(rows.filter((_, j) => j !== i));
  const makeDefault = (i: number) => {
    if (i === 0) return;
    const next = [...rows];
    const [row] = next.splice(i, 1);
    onChange([row, ...next]);
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Labor rates we charge</Label>
        <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-[11px]"
          onClick={() => onChange([...rows, blankClientLaborRate()])}>
          <Plus size={12} className="mr-1" /> Add rate
        </Button>
      </div>

      <p className="text-[11px] leading-relaxed text-text-muted">
        What this client is billed for labor. A new job for them starts on the
        first rate; the rest are there to pick from. This is separate from what
        the tech is paid on the job.
      </p>

      {rows.length === 0 && (
        <p className="rounded-lg border border-dashed border-border-sub px-3 py-2.5 text-[12px] text-text-muted">
          No rates set — jobs for this client fall back to the job&rsquo;s own figure.
        </p>
      )}

      {rows.map((r, i) => (
        <div key={r.id} className="flex flex-wrap items-end gap-2 rounded-lg border border-border-sub bg-bg-primary p-2">
          <div className="min-w-[120px] flex-1 space-y-1">
            <Label className="text-[10px] text-text-muted">Name</Label>
            <Input value={r.label} placeholder="Standard" className="h-9 text-[12px]"
              onChange={e => set(i, { label: e.target.value })} />
          </div>
          <div className="w-[96px] space-y-1">
            <Label className="text-[10px] text-text-muted">Rate ($)</Label>
            <Input value={r.rate || ''} placeholder="0.00" inputMode="decimal"
              className="h-9 font-mono text-[12px] text-text-green"
              onChange={e => set(i, { rate: parseFloat(e.target.value) || 0 })} />
          </div>
          <div className="w-[104px] space-y-1">
            <Label className="text-[10px] text-text-muted">Per</Label>
            <Select value={r.unit} onValueChange={(v: 'hour' | 'flat') => set(i, { unit: v })}>
              <SelectTrigger className="h-9 text-[12px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="hour">Hour</SelectItem>
                <SelectItem value="flat">Flat</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-1">
            {i === 0 ? (
              <span className="rounded-full bg-text-green/10 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-text-green">Default</span>
            ) : (
              <Button type="button" size="sm" variant="outline" className="h-9 px-2 text-[11px]"
                onClick={() => makeDefault(i)} title="Use this one on new jobs">
                Make default
              </Button>
            )}
            <Button type="button" size="sm" variant="ghost" className="h-9 w-9 px-0 text-text-muted hover:text-text-red"
              onClick={() => remove(i)} aria-label={`Remove ${r.label || 'rate'}`}>
              <Trash2 size={13} />
            </Button>
          </div>
        </div>
      ))}

      {error && <p className="text-[12px] text-text-red">{error}</p>}
    </div>
  );
}
