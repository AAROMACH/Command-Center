'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  applyClientLaborRate, describeLaborRate, normalizeClientLaborRates,
  type JobBillRate,
} from '@/lib/client-labor-rates';

const CUSTOM = '__custom__';

/**
 * What the client is charged for labor on this job.
 *
 * Sits beside the tech's pay rather than replacing it: they were the same
 * field, so an invoice billed whatever the tech earned. Pre-filled from the
 * client's rate card when a client is picked, and still typeable for a job
 * priced on its own.
 */
export function ClientBillRateField({ clientLaborRates, value, onChange, clientName }: {
  /** The picked client's rate card, raw off the doc. */
  clientLaborRates?: unknown;
  value: Partial<JobBillRate> | null | undefined;
  onChange: (v: JobBillRate | null) => void;
  clientName?: string;
}) {
  const card = normalizeClientLaborRates(clientLaborRates);
  const rate = Number(value?.billRate) || 0;
  const unit = value?.billRateUnit === 'flat' ? 'flat' : 'hour';
  const label = String(value?.billRateLabel || '').trim();
  // Matched by name AND figure: a card edited after the job was made should
  // read as custom rather than silently claim the new rate.
  const picked = card.find(r => r.label === label && r.rate === rate && r.unit === unit);

  return (
    <div className="space-y-2 rounded-lg border border-brand-blue/30 bg-brand-blue/5 p-3">
      <Label className="text-[12px] font-medium text-brand-blue">
        Client bill rate
      </Label>

      {card.length > 0 && (
        <Select
          value={picked ? picked.id : rate ? CUSTOM : ''}
          onValueChange={v => {
            if (v === CUSTOM) { onChange({ billRate: rate, billRateUnit: unit, billRateLabel: null }); return; }
            const r = card.find(x => x.id === v);
            onChange(r ? applyClientLaborRate(r) : null);
          }}>
          <SelectTrigger aria-label="Client bill rate" className="h-10 text-xs font-bold tracking-wider">
            <SelectValue placeholder="Pick a rate…" />
          </SelectTrigger>
          <SelectContent>
            {card.map((r, i) => (
              <SelectItem key={r.id} value={r.id} className="text-xs font-bold">
                {r.label} — {describeLaborRate(r)}{i === 0 ? ' · default' : ''}
              </SelectItem>
            ))}
            <SelectItem value={CUSTOM} className="text-xs font-bold">Custom for this job…</SelectItem>
          </SelectContent>
        </Select>
      )}

      {(card.length === 0 || !picked) && (
        <div className="grid grid-cols-[1fr_104px] gap-2">
          <Input
            inputMode="decimal" placeholder="0.00" value={rate || ''}
            className="h-10 bg-bg-primary font-mono text-sm text-brand-blue"
            aria-label="Client bill rate"
            onChange={e => {
              const n = parseFloat(e.target.value) || 0;
              onChange(n > 0 ? { billRate: n, billRateUnit: unit, billRateLabel: label || null } : null);
            }} />
          <Select value={unit} onValueChange={(v: 'hour' | 'flat') => {
            onChange(rate > 0 ? { billRate: rate, billRateUnit: v, billRateLabel: label || null } : null);
          }}>
            <SelectTrigger aria-label="Billed per" className="h-10 text-xs font-bold"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="hour">Per hour</SelectItem>
              <SelectItem value="flat">Flat</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      <p className="text-[11px] leading-relaxed text-text-muted">
        {card.length === 0
          ? `${clientName ? `${clientName} has` : 'This client has'} no rate card — set one on their client page and new jobs will start on it. Left blank, the invoice falls back to the job's pay.`
          : 'What the invoice bills for labor. Separate from the tech’s pay above.'}
      </p>
    </div>
  );
}
