'use client';

import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { Banknote, Check, Loader2, Undo2 } from 'lucide-react';
import { db } from '@/lib/firebase';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import {
  recordStaffPayWeek, staffPayDueForWeek, staffPayWeekTotals, updateStaffPayEntry,
  type StaffPayEntry, type StaffPayPlan,
} from '@/lib/staff-pay';

export function useStaffPayOnLog(personId: string, weekOf: string) {
  const [plans, setPlans] = useState<{ personId: string; rows: StaffPayPlan[] }>();
  const [entries, setEntries] = useState<{ personId: string; rows: StaffPayEntry[] }>();

  useEffect(() => {
    if (!personId) return;
    const unsubPlans = onSnapshot(
      query(collection(db, 'staffPayPlans'), where('personId', '==', personId)),
      s => setPlans({ personId, rows: s.docs.map(d => ({ ...d.data(), id: d.id } as StaffPayPlan)) }),
      () => setPlans({ personId, rows: [] }));
    const unsubEntries = onSnapshot(
      query(collection(db, 'staffPayEntries'), where('personId', '==', personId)),
      s => setEntries({ personId, rows: s.docs.map(d => ({ ...d.data(), id: d.id } as StaffPayEntry)) }),
      () => setEntries({ personId, rows: [] }));
    return () => { unsubPlans(); unsubEntries(); };
  }, [personId]);

  return useMemo(() => {
    const due = staffPayDueForWeek(
      plans?.personId === personId ? plans.rows : [],
      entries?.personId === personId ? entries.rows : [],
      personId,
      weekOf,
    );
    return { due, totals: staffPayWeekTotals(due) };
  }, [plans, entries, personId, weekOf]);
}

export function StaffPayOnLog({
  staffPay, personName, weekOf, by, canEdit, className,
}: {
  staffPay: ReturnType<typeof useStaffPayOnLog>;
  personName: string;
  weekOf: string;
  by: string;
  canEdit: boolean;
  className?: string;
}) {
  const { toast } = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [partial, setPartial] = useState<Record<string, string>>({});
  const { due, totals } = staffPay;

  if (due.length === 0) return null;

  const record = async (
    plan: StaffPayPlan, scheduled: number, status: 'paid' | 'skipped', paid: number, entry: StaffPayEntry | null,
  ) => {
    if (busyId) return;
    setBusyId(plan.id);
    try {
      if (entry) {
        await updateStaffPayEntry(entry, { paid: status === 'skipped' ? 0 : paid, note: entry.note }, by);
      } else {
        await recordStaffPayWeek(plan, weekOf, scheduled, status, paid, by);
      }
      setEditingId(null);
      toast({
        title: status === 'skipped' ? 'Marked skipped' : 'Recorded as paid',
        description: status === 'skipped'
          ? `${plan.label} — the week goes to the plan's bank, still owed.`
          : `${plan.label} — $${paid.toFixed(2)}.`,
      });
    } catch (e) {
      toast({ variant: 'destructive', title: 'Could not record it', description: (e as Error).message });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className={cn('rounded-xl border border-brand-blue/40 bg-brand-blue/5 px-3 py-2 space-y-2 text-left', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-brand-blue">
          <Banknote size={12} /> Staff bank this week
        </p>
        <p className="text-[11px] text-text-muted">
          ${totals.paid.toFixed(2)} of ${totals.scheduled.toFixed(2)}
          {totals.openCount > 0 && <span className="ml-1.5 font-semibold text-accent-gold">{totals.openCount} not recorded</span>}
        </p>
      </div>

      {due.map(({ plan, scheduled, entry }) => {
        const busy = busyId === plan.id;
        const editing = editingId === plan.id;
        const key = plan.id;
        return (
          <div key={key} className="flex flex-wrap items-center justify-between gap-2 border-t border-border-sub pt-1.5 first:border-0 first:pt-0">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12px] font-semibold text-text-primary">{plan.label}</p>
              <p className="text-[11px] text-text-muted">
                {entry
                  ? entry.status === 'skipped'
                    ? `Skipped — $${scheduled.toFixed(2)} still owed, in the plan's bank`
                    : `Paid $${(entry.paid || 0).toFixed(2)}${entry.paid < scheduled ? ` of $${scheduled.toFixed(2)} — the rest is banked` : ''}`
                  : `$${scheduled.toFixed(2)} due`}
                {entry?.by ? ` · ${entry.by}` : ''}
              </p>
            </div>

            {!canEdit ? null : entry && !editing ? (
              <Button size="sm" variant="outline" className="h-7 px-2 text-[11px]" disabled={!!busyId}
                onClick={() => {
                  setPartial(p => ({ ...p, [key]: (entry.status === 'paid' ? entry.paid : scheduled).toFixed(2) }));
                  setEditingId(key);
                }}
                title="Edit this week's Staff bank decision">
                <Undo2 size={12} className="mr-1" />
                Redo
              </Button>
            ) : (
              <div className="flex items-center gap-1.5">
                {/* Part of an installment can be paid now and the rest later;
                    whatever is short goes to the plan's bank, not away. */}
                <Input
                  value={partial[key] ?? ''}
                  onChange={e => setPartial(p => ({ ...p, [key]: e.target.value }))}
                  placeholder={scheduled.toFixed(2)}
                  inputMode="decimal"
                  className="h-7 w-20 text-[11px]"
                  aria-label={`Amount paid for ${plan.label}`}
                  disabled={!!busyId}
                />
                <Button size="sm" className="h-7 px-2 text-[11px] bg-text-green text-white hover:bg-text-green/90" disabled={!!busyId}
                  onClick={() => {
                    const typed = parseFloat(partial[key] ?? '');
                    const paid = Number.isFinite(typed) ? Math.max(0, typed) : scheduled;
                    record(plan, scheduled, paid > 0 ? 'paid' : 'skipped', paid, entry);
                  }}>
                  {busy ? <Loader2 size={12} className="mr-1 animate-spin" /> : <Check size={12} className="mr-1" />}
                  Paid
                </Button>
                <Button size="sm" variant="outline" className="h-7 px-2 text-[11px]" disabled={!!busyId}
                  onClick={() => record(plan, scheduled, 'skipped', 0, entry)}
                  title="Not paid this week — it stays owed in the plan's bank">
                  Skip
                </Button>
                {editing && (
                  <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px]" disabled={!!busyId}
                    onClick={() => setEditingId(null)}>Cancel</Button>
                )}
              </div>
            )}
          </div>
        );
      })}

      <p className="text-[10px] leading-relaxed text-text-muted">
        Not part of {personName}&rsquo;s job payout — tracked separately so the pay stub shows both.
      </p>
    </div>
  );
}
