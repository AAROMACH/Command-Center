'use client';

import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { Banknote, Check, Loader2, Undo2 } from 'lucide-react';
import { db } from '@/lib/firebase';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { PAY_KIND_TEXT } from '@/lib/pay-kinds';
import {
  recordStaffPayWeek, staffPayDueForWeek, staffPayWeekTotals, updateStaffPayEntry,
  type StaffPayEntry, type StaffPayPlan,
} from '@/lib/staff-pay';
import { cents } from '@/lib/display-money';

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
      () => setEntries(undefined));
    return () => { unsubPlans(); unsubEntries(); };
  }, [personId]);

  return useMemo(() => {
    const due = plans?.personId === personId && entries?.personId === personId
      ? staffPayDueForWeek(plans.rows, entries.rows, personId, weekOf)
      : [];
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

  const openPlans = due.filter(({ remainingBalance }) => remainingBalance !== 0);
  if (openPlans.length === 0) return null;

  const record = async (
    plan: StaffPayPlan, scheduled: number, status: 'paid' | 'skipped', paid: number, entry: StaffPayEntry | null,
  ) => {
    if (busyId) return;
    setBusyId(plan.id);
    try {
      if (entry) {
        await updateStaffPayEntry(plan, entry, { paid: status === 'skipped' ? 0 : paid, note: entry.note }, by);
      } else {
        await recordStaffPayWeek(plan, weekOf, scheduled, status, paid, by);
      }
      setEditingId(null);
      toast({
        title: status === 'skipped' ? 'Marked skipped' : plan.direction === 'they_owe' ? 'Payment received' : 'Recorded as paid',
        description: status === 'skipped'
          ? scheduled > 0
            ? `${plan.label} — the week goes to the plan's bank, still owed.`
            : `${plan.label} — the balance stays open.`
          : `${plan.label} — $${cents(paid)}.`,
      });
    } catch (e) {
      toast({ variant: 'destructive', title: 'Could not record it', description: (e as Error).message });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className={cn('space-y-2 rounded-xl border border-brand-purple/40 bg-brand-purple/5 p-3 text-left', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={cn('flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider', PAY_KIND_TEXT.staff)}>
          <Banknote size={12} /> Staff bank this week
        </p>
        <p className="text-[11px] text-text-muted">
          ${cents(totals.paid)} paid
          {totals.openCount > 0 && <span className="ml-1.5 font-semibold text-accent-gold">{totals.openCount} not recorded</span>}
        </p>
      </div>

      {openPlans.map(({ plan, scheduled, entry, remainingBalance, paidFromBank }) => {
        const busy = busyId === plan.id;
        const editing = editingId === plan.id;
        const key = plan.id;
        const isBalance = plan.kind === 'balance';
        const remaining = remainingBalance ?? 0;
        const receivesPayment = isBalance && plan.direction === 'they_owe';
        const recorded = entry?.status === 'paid' ? entry.paid : 0;
        const paidThisWeek = recorded + paidFromBank;
        const maxPayment = (remainingBalance ?? 0) + recorded;
        const typed = partial[key]?.trim();
        const defaultAmount = isBalance ? 0 : scheduled || Math.min(remaining, plan.weeklyAmount);
        const amount = typed ? Number(typed) : defaultAmount;
        const canRecord = canEdit && (!isBalance || !!entry || maxPayment > 0);
        return (
          <div key={key} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-purple/40 bg-brand-purple/10 px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12px] font-semibold text-text-primary">{plan.label}</p>
              <p className="text-[11px] text-text-muted">
                {isBalance ? (
                  <>
                    {paidThisWeek > 0 && <>{receivesPayment ? 'Received' : 'Paid'} ${cents(paidThisWeek)} this week · </>}
                    {entry?.status === 'skipped' && 'Skipped · '}
                    ${cents(remaining)} remaining
                  </>
                ) : entry
                  ? entry.status === 'skipped'
                    ? scheduled > 0 ? `Skipped — $${cents(scheduled)} still owed, in the plan's bank` : 'Skipped'
                    : `Paid $${cents(entry.paid || 0)}${entry.paid < scheduled ? ` of $${cents(scheduled)} — the rest is banked` : ''}`
                  : scheduled > 0 ? `$${cents(scheduled)} due` : 'Banked amount available'}
                {!isBalance && remainingBalance !== null && ` · $${cents(remaining)} remaining`}
                {entry?.by ? ` · ${entry.by}` : ''}
              </p>
            </div>

            {!canRecord ? null : entry && !editing ? (
              <Button size="sm" variant="outline" className="h-7 px-2 text-[11px]" disabled={!!busyId}
                onClick={() => {
                  const initial = entry.status === 'paid' ? entry.paid.toFixed(2) : isBalance ? '' : defaultAmount.toFixed(2);
                  setPartial(p => ({ ...p, [key]: initial }));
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
                  placeholder={defaultAmount.toFixed(2)}
                  inputMode="decimal"
                  className="h-7 w-20 text-[11px]"
                  aria-label={`Amount ${receivesPayment ? 'received' : 'paid'} for ${plan.label}`}
                  disabled={!!busyId}
                />
                <Button size="sm" className="h-7 px-2 text-[11px] bg-text-green text-on-positive hover:bg-text-green/90"
                  disabled={!!busyId || !Number.isFinite(amount) || amount <= 0 || (isBalance && amount > maxPayment + 0.004)}
                  onClick={() => record(plan, scheduled, 'paid', amount, entry)}>
                  {busy ? <Loader2 size={12} className="mr-1 animate-spin" /> : <Check size={12} className="mr-1" />}
                  {receivesPayment ? 'Received' : 'Paid'}
                </Button>
                <Button size="sm" variant="outline" className="h-7 px-2 text-[11px]" disabled={!!busyId}
                  onClick={() => record(plan, scheduled, 'skipped', 0, entry)}
                  title={isBalance ? 'No payment toward this balance this week' : "Not paid this week — it stays owed in the plan's bank"}>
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
