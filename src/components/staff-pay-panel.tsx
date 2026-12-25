'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { CheckCircle2, ChevronDown, ChevronRight, Loader2, PiggyBank, Plus, SkipForward } from 'lucide-react';
import { db } from '@/lib/firebase';
import { onSharedSnapshot } from '@/lib/shared-snapshot';
import { isClient } from '@/lib/permissions';
import { reportingWeekOf } from '@/lib/weekly-log-core';
import {
  createStaffPayPlan, deleteStaffPayEntry, deleteStaffPayPlan, payFromBank, recordStaffPayWeek, setStaffPayPaused, summarizePlan, updateStaffPayEntry, updateStaffPayPlan,
  type PlanSummary, type PlanWeek, type StaffPayEntry, type StaffPayPlan,
} from '@/lib/staff-pay';
import type { Technician } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { askConfirm } from '@/lib/ask';
import { displayDate } from '@/lib/display-date';

const staffBankCard = 'space-y-3 rounded-xl border border-brand-purple/40 bg-brand-purple/5 p-4';

const money = (n: number) => `$${(Number(n) || 0).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;

/** "Every week" / "Installment of $2,000" / "Balance of $1,200 — they owe us". */
export function planKindLabel(plan: StaffPayPlan): string {
  const dir = plan.direction === 'they_owe' ? ' — they owe us' : '';
  if (plan.kind === 'installment') return `Installment of ${money(plan.total || 0)}${dir}`;
  if (plan.kind === 'balance') return `Balance of ${money(plan.total || 0)}, paid any amounts${dir}`;
  return 'Every week';
}

/** Status chip for one week of a plan. */
export function WeekChip({ w, current }: { w: PlanWeek; current?: boolean }) {
  const e = w.entry;
  const label = e ? (e.status === 'skipped' ? 'Skipped — banked' : e.paid > e.scheduled ? 'Paid + catch-up' : e.paid < e.scheduled ? 'Paid short — rest banked' : 'Paid')
    : w.paused ? 'Paused' : current ? 'Not recorded yet' : 'Not recorded';
  const cls = !e ? (w.paused || current ? 'border-border-sub text-text-muted' : 'border-brand-red/40 text-brand-red')
    : e.status === 'skipped' || e.paid < e.scheduled ? 'border-accent-gold/40 bg-accent-gold/10 text-accent-gold' : 'border-text-green/40 bg-text-green/10 text-text-green';
  const text = w.paused && e ? (e.status === 'paid' ? 'Paid · paused week' : 'Skipped · paused week') : label;
  return <span className={cn('rounded-full border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap', cls)}>{text}</span>;
}

function balancePayments(summary: PlanSummary): StaffPayEntry[] {
  const weeklyPayments = summary.weeks.flatMap(week => week.entry?.status === 'paid' ? [week.entry] : []);
  return [...summary.bankPayouts, ...weeklyPayments].sort((a, b) => b.at.localeCompare(a.at));
}

/** Plan totals line shared by payroll and the person's own view. */
export function PlanTotals({ plan, s }: { plan: StaffPayPlan; s: PlanSummary }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[12px]">
      {plan.kind === 'balance'
        ? <div><p className="text-text-muted">Total</p><p className="font-mono font-semibold text-text-primary">{money(plan.total || 0)}</p></div>
        : <div><p className="text-text-muted">Each week</p><p className="font-mono font-semibold text-text-primary">{money(plan.weeklyAmount)}</p></div>}
      <div><p className="text-text-muted">{plan.direction === 'they_owe' ? 'Paid back so far' : 'Paid so far'}</p><p className="font-mono font-semibold text-text-green">{money(s.paidTotal)}</p></div>
      {plan.kind === 'balance' ? (
        <>
          <div><p className="text-text-muted">{plan.direction === 'they_owe' ? 'They still owe' : 'Still owed'}</p><p className={cn('font-mono font-semibold', (s.remaining || 0) > 0 ? 'text-accent-gold' : 'text-text-primary')}>{money(s.remaining || 0)}</p></div>
          <div><p className="text-text-muted">Payments</p><p className="font-mono font-semibold text-text-primary">{balancePayments(s).length}</p></div>
        </>
      ) : plan.kind === 'installment' ? (
        <>
          {/* The whole unpaid balance is owed; "behind" is just the missed/short weeks within it. */}
          <div><p className="text-text-muted">Still owed (of {money(plan.total || 0)})</p><p className={cn('font-mono font-semibold', (s.remaining || 0) > 0 ? 'text-accent-gold' : 'text-text-primary')}>{money(s.remaining || 0)}</p></div>
          <div><p className="text-text-muted">Behind schedule</p><p className={cn('font-mono font-semibold', s.banked > 0 ? 'text-brand-red' : 'text-text-primary')}>{money(s.banked)}</p></div>
        </>
      ) : (
        <>
          <div><p className="text-text-muted">Banked (owed)</p><p className={cn('font-mono font-semibold', s.banked > 0 ? 'text-accent-gold' : 'text-text-primary')}>{money(s.banked)}</p></div>
          <div><p className="text-text-muted">Weeks recorded</p><p className="font-mono font-semibold text-text-primary">{s.weeks.filter(w => w.entry).length}</p></div>
        </>
      )}
    </div>
  );
}

/**
 * Payroll Audit → Staff bank: weekly bonuses and installment payments outside
 * job logs. Each week payroll marks Paid (amount) or Skipped; skipped or
 * short weeks are banked as owed until caught up.
 */
/**
 * A recurring plan's week: tick "Paid" if it went out, then Pay out. Paying
 * out with the box unticked banks the week as owed.
 */
function RecurringWeekRow({ plan, week, current, by }: { plan: StaffPayPlan; week: PlanWeek; current: string; by: string }) {
  const { toast } = useToast();
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const payOut = async () => {
    if (!checked && !(await askConfirm(`${money(week.scheduled)} for ${plan.personName} (week of ${displayDate(week.weekOf)}) goes in the bank as owed, because “Paid” isn't ticked.`, { title: 'Record as not paid?', confirmLabel: 'Record as owed' }))) return;
    setBusy(true);
    try {
      await recordStaffPayWeek(plan, week.weekOf, week.scheduled, checked ? 'paid' : 'skipped', checked ? week.scheduled : 0, by);
      toast({ title: checked ? `Paid ${money(week.scheduled)}` : 'Not paid — banked as owed' });
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Could not record', description: e.message });
    } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border-sub bg-bg-primary px-3 py-2">
      <label className="flex flex-1 min-w-[180px] cursor-pointer items-center gap-2.5">
        <Checkbox checked={checked} onCheckedChange={v => setChecked(!!v)} disabled={busy} aria-label={`Paid — week of ${displayDate(week.weekOf)}`} />
        <span className="text-[13px] font-medium text-text-primary">Week of {displayDate(week.weekOf)}{week.weekOf === current ? ' (this week)' : ''} · {money(week.scheduled)}</span>
      </label>
      <span className="text-[11px] text-text-muted">{checked ? 'Paid' : 'Not paid — will be banked'}</span>
      <Button size="sm" className={cn('h-8', checked ? 'bg-text-green hover:bg-text-green/90 text-on-positive' : '')} variant={checked ? 'default' : 'outline'} disabled={busy} onClick={payOut}>
        {busy ? <Loader2 size={13} className="mr-1 animate-spin" /> : <CheckCircle2 size={13} className="mr-1" />} Pay out
      </Button>
    </div>
  );
}

export function StaffPayPanel({ by, canEdit }: { by: string; canEdit: boolean }) {
  const { toast } = useToast();
  const [plans, setPlans] = useState<StaffPayPlan[]>([]);
  const [entries, setEntries] = useState<StaffPayEntry[]>([]);
  const [people, setPeople] = useState<Technician[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<StaffPayPlan | null>(null);
  const [bankPay, setBankPay] = useState<{ plan: StaffPayPlan; max: number } | null>(null);
  const [editEntry, setEditEntry] = useState<{ plan: StaffPayPlan; entry: StaffPayEntry } | null>(null);
  const [recording, setRecording] = useState<{ plan: StaffPayPlan; week: PlanWeek; banked: number } | null>(null);

  useEffect(() => {
    const u1 = onSnapshot(collection(db, 'staffPayPlans'), s => setPlans(s.docs.map(d => ({ ...d.data(), id: d.id } as StaffPayPlan))), () => setPlans([]));
    const u2 = onSnapshot(collection(db, 'staffPayEntries'), s => setEntries(s.docs.map(d => ({ ...d.data(), id: d.id } as StaffPayEntry))), () => setEntries([]));
    const u3 = onSharedSnapshot('users', s => setPeople(s.docs.map(d => ({ ...d.data(), id: d.id } as Technician)).filter(u => !isClient(u) && u.accountStatus !== 'inactive')
      .sort((a, b) => (a.name || '').localeCompare(b.name || ''))), () => setPeople([]));
    return () => { u1(); u2(); u3(); };
  }, []);

  const current = reportingWeekOf();
  const rows = useMemo(() => plans
    .map(p => ({ plan: p, s: summarizePlan(p, entries, current) }))
    .sort((a, b) => Number(b.plan.active) - Number(a.plan.active) || a.plan.personName.localeCompare(b.plan.personName)), [plans, entries, current]);
  const needs = rows.filter(r => r.plan.active && !r.s.done && (
    (r.s.thisWeek && !r.s.thisWeek.entry && r.s.thisWeek.scheduled > 0) || r.s.unrecorded.length
  ));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[14px] font-semibold text-brand-purple flex items-center gap-2"><PiggyBank size={15} /> Staff bank</p>
          <p className="text-[12px] text-text-muted">Recurring staff payments, installments and balances owed in either direction. Skipped or short weekly payments are banked as owed. To pay a paused week, open that plan’s history.</p>
        </div>
        {canEdit && <Button size="sm" className="h-9 bg-brand-red hover:bg-brand-red/90 text-white" onClick={() => setAdding(true)}><Plus size={14} className="mr-1.5" /> Add pay plan</Button>}
      </div>

      {needs.length > 0 && (
        <p className="rounded-lg border border-accent-gold/40 bg-accent-gold/5 px-3 py-2 text-[12px] text-text-primary">
          {needs.length} plan{needs.length === 1 ? '' : 's'} need this week (or an earlier week) marked: {needs.map(r => `${r.plan.personName} · ${r.plan.label}`).join(', ')}.
        </p>
      )}

      {!rows.length && <p className="rounded-lg border border-dashed border-border-sub p-8 text-center text-[13px] text-text-muted">No pay plans yet. Add one for a weekly bonus or a payment spread over several checks.</p>}

      <div className="space-y-3">
        {rows.map(({ plan, s }) => {
          const isOpen = open === plan.id;
          const toMark = [s.thisWeek, ...s.unrecorded].filter((w): w is PlanWeek => !!w && !w.entry && w.scheduled > 0);
          const payments = plan.kind === 'balance' ? balancePayments(s) : s.bankPayouts;
          return (
            <div key={plan.id} className={cn(staffBankCard, !plan.active && 'opacity-60')}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[14px] font-semibold text-text-primary">{plan.personName} · {plan.label}</p>
                  <p className="text-[12px] text-text-muted">{planKindLabel(plan)} · since week of {displayDate(plan.startWeek)}{!plan.active ? ' · paused' : s.done ? ' · paid in full' : ''}</p>
                </div>
                {canEdit && (
                  <div className="flex gap-1">
                  <Button size="sm" variant="ghost" className="h-8 text-text-muted" onClick={() => setEditing(plan)}>Edit</Button>
                  <Button size="sm" variant="ghost" className="h-8 text-text-muted" onClick={async () => {
                    try {
                      await setStaffPayPaused(plan, plan.active);
                      toast({ title: plan.active ? 'Paused — nothing is owed while paused' : 'Resumed from this week' });
                    } catch (e: any) { toast({ variant: 'destructive', title: 'Could not update', description: e.message }); }
                  }}>{plan.active ? 'Pause' : 'Resume'}</Button>
                  <Button size="sm" variant="ghost" className="h-8 text-text-muted hover:text-brand-red" onClick={async () => {
                    if (!(await askConfirm(`Delete "${plan.label}" for ${plan.personName}? This removes the plan and every payment recorded on it. It can't be undone.`))) return;
                    try { await deleteStaffPayPlan(plan.id); toast({ title: 'Pay plan deleted' }); }
                    catch (e: any) { toast({ variant: 'destructive', title: 'Could not delete', description: e?.code === 'permission-denied' ? 'Only payroll admins can delete pay plans.' : e.message }); }
                  }}>Delete</Button>
                  </div>
                )}
              </div>
              <PlanTotals plan={plan} s={s} />
              {canEdit && (plan.kind === 'recurring' ? s.banked : (s.remaining || 0)) > 0 && (
                <Button size="sm" variant={plan.kind === 'balance' ? 'default' : 'outline'} className="h-8" onClick={() => setBankPay({ plan, max: plan.kind === 'recurring' ? s.banked : (s.remaining || 0) })}>
                  <PiggyBank size={13} className="mr-1" /> {plan.kind === 'balance' ? (plan.direction === 'they_owe' ? 'Record payment received' : 'Record payment') : 'Pay from bank'}
                </Button>
              )}
              {payments.length > 0 && (
                <div className="space-y-0.5 text-[12px]">
                  {payments.map(e => (
                    <p key={e.id} className="text-text-secondary flex flex-wrap items-center gap-x-2">
                      <span><span className="font-mono font-semibold text-text-green">{money(e.paid)}</span> {plan.kind === 'balance' ? (plan.direction === 'they_owe' ? 'received' : 'paid') : 'paid from bank'} · {e.kind === 'bank_payout' ? new Date(e.at).toLocaleDateString() : `week of ${displayDate(e.weekOf)}`} · {e.by}{e.note ? ` — ${e.note}` : ''}</span>
                      {canEdit && <>
                        <button type="button" className="text-[11px] text-text-muted hover:text-text-primary underline" onClick={() => setEditEntry({ plan, entry: e })}>Edit</button>
                        <button type="button" className="text-[11px] text-text-muted hover:text-brand-red underline" onClick={async () => {
                          if (!(await askConfirm(`Delete the ${money(e.paid)} payment from ${new Date(e.at).toLocaleDateString()}? It goes back to owed.`))) return;
                          try { await deleteStaffPayEntry(e.id); toast({ title: 'Payment deleted' }); }
                          catch (err: any) { toast({ variant: 'destructive', title: 'Could not delete', description: err.message }); }
                        }}>Delete</button>
                      </>}
                    </p>
                  ))}
                </div>
              )}

              {plan.active && !s.done && canEdit && toMark.length > 0 && plan.kind === 'recurring' && (
                <div className="space-y-1.5">
                  {toMark.map(w => <RecurringWeekRow key={w.weekOf} plan={plan} week={w} current={current} by={by} />)}
                </div>
              )}

              {plan.active && !s.done && canEdit && toMark.length > 0 && plan.kind !== 'recurring' && (
                <div className="space-y-1.5">
                  {toMark.map(w => (
                    <div key={w.weekOf} className="flex flex-wrap items-center gap-2 rounded-lg border border-border-sub bg-bg-primary px-3 py-2">
                      <span className="text-[13px] font-medium text-text-primary flex-1 min-w-[150px]">Week of {displayDate(w.weekOf)}{w.weekOf === current ? ' (this week)' : ''} · {money(w.scheduled)}</span>
                      <Button size="sm" className="h-8 bg-text-green hover:bg-text-green/90 text-on-positive" onClick={() => setRecording({ plan, week: w, banked: s.banked })}>
                        <CheckCircle2 size={13} className="mr-1" /> Paid
                      </Button>
                      <Button size="sm" variant="outline" className="h-8" onClick={async () => {
                        if (!(await askConfirm(`Skip ${money(w.scheduled)} for ${plan.personName} (week of ${displayDate(w.weekOf)})? It's added to the bank as owed.`))) return;
                        try { await recordStaffPayWeek(plan, w.weekOf, w.scheduled, 'skipped', 0, by); toast({ title: 'Skipped — banked as owed' }); }
                        catch (e: any) { toast({ variant: 'destructive', title: 'Could not record', description: e.message }); }
                      }}><SkipForward size={13} className="mr-1" /> Skip</Button>
                    </div>
                  ))}
                </div>
              )}

              {plan.kind !== 'balance' && <button type="button" className="text-[12px] text-text-muted hover:text-text-primary flex items-center gap-1" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : plan.id)}>
                {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Week-by-week history
              </button>}
              {isOpen && (
                <div className="divide-y divide-brand-purple/20 rounded-lg border border-brand-purple/30 bg-brand-purple/5">
                  {s.weeks.map(w => (
                    <div key={w.weekOf} className="flex flex-wrap items-center gap-2 px-3 py-2 text-[12px]">
                      <span className="flex-1 min-w-[120px] text-text-primary">Week of {displayDate(w.weekOf)}</span>
                      {!w.paused && <span className="font-mono text-text-muted">due {money(w.scheduled)}</span>}
                      {w.entry && <span className="font-mono font-semibold text-text-primary">paid {money(w.entry.status === 'paid' ? w.entry.paid : 0)}</span>}
                      <WeekChip w={w} current={w.weekOf === current} />
                      {w.paused && !w.entry && canEdit && plan.kind === 'recurring' && plan.weeklyAmount > 0 && (
                        <Button size="sm" variant="outline" className="h-7" onClick={() =>
                          setRecording({ plan, week: { ...w, scheduled: plan.weeklyAmount }, banked: 0 })
                        }>Record payment</Button>
                      )}
                      {w.entry && canEdit && <>
                        <button type="button" className="text-[11px] text-text-muted hover:text-text-primary underline" onClick={() => setEditEntry({ plan, entry: w.entry! })}>Edit</button>
                        <button type="button" className="text-[11px] text-text-muted hover:text-brand-red underline" onClick={async () => {
                          if (!(await askConfirm(`Clear the week of ${displayDate(w.weekOf)}? It goes back to not recorded.`))) return;
                          try { await deleteStaffPayEntry(w.entry!.id); toast({ title: 'Week cleared' }); }
                          catch (err: any) { toast({ variant: 'destructive', title: 'Could not clear', description: err.message }); }
                        }}>Clear</button>
                      </>}
                      {w.entry?.note && <span className="basis-full text-[11px] text-text-muted">{w.entry.note} — {w.entry.by}</span>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <AddPlanDialog open={adding || !!editing} editing={editing} onClose={() => { setAdding(false); setEditing(null); }} people={people} by={by} />
      <RecordPaidDialog rec={recording} onClose={() => setRecording(null)} by={by} />
      <BankPayDialog rec={bankPay} onClose={() => setBankPay(null)} by={by} />
      <EditEntryDialog rec={editEntry} onClose={() => setEditEntry(null)} by={by} />
    </div>
  );
}

/** Add a pay plan, or edit one (`editing`): the person and type stay; name, amounts, start week and notes can change. */
function AddPlanDialog({ open, onClose, people, by, editing }: { open: boolean; onClose: () => void; people: Technician[]; by: string; editing?: StaffPayPlan | null }) {
  const { toast } = useToast();
  const [personId, setPersonId] = useState('');
  const [kind, setKind] = useState<StaffPayPlan['kind']>('recurring');
  const [direction, setDirection] = useState<'we_owe' | 'they_owe'>('we_owe');
  const [label, setLabel] = useState('');
  const [weekly, setWeekly] = useState('');
  const [total, setTotal] = useState('');
  const [start, setStart] = useState(reportingWeekOf());
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    if (editing) {
      setPersonId(editing.personId); setKind(editing.kind); setLabel(editing.label); setDirection(editing.direction || 'we_owe');
      setWeekly(String(editing.weeklyAmount)); setTotal(editing.total != null ? String(editing.total) : '');
      setStart(editing.startWeek); setNotes(editing.notes || '');
    } else { setPersonId(''); setKind('recurring'); setDirection('we_owe'); setLabel(''); setWeekly(''); setTotal(''); setStart(reportingWeekOf()); setNotes(''); }
  }, [open, editing]);
  const person = people.find(p => p.id === personId) || (editing ? ({ id: editing.personId, name: editing.personName } as Technician) : undefined);
  const startIso = (() => { const [m, d, y] = start.split('-'); return y ? `${y}-${m}-${d}` : ''; })();
  const ok = !!person && !!label.trim() && (kind === 'balance' || Number(weekly) > 0) && (kind === 'recurring' || Number(total) > 0);
  const save = async () => {
    setBusy(true);
    try {
      if (editing) {
        await updateStaffPayPlan(editing.id, {
          label: label.trim(), weeklyAmount: kind === 'balance' ? 0 : Number(weekly), total: kind !== 'recurring' ? Number(total) : null, startWeek: start, notes: notes.trim() || null,
          ...(kind !== 'recurring' ? { direction } : {}),
        });
        toast({ title: 'Pay plan updated', description: 'Weeks already recorded keep their amounts.' });
      } else {
        await createStaffPayPlan({ personId, personName: person!.name || 'Staff', kind, direction, label: label.trim(), weeklyAmount: kind === 'balance' ? 0 : Number(weekly), total: kind !== 'recurring' ? Number(total) : null, startWeek: start, active: true, notes: notes.trim() || null, createdBy: by });
        toast({ title: 'Pay plan added' });
      }
      setPersonId(''); setLabel(''); setWeekly(''); setTotal('');
      onClose();
    } catch (e: any) { toast({ variant: 'destructive', title: 'Could not add', description: e?.code === 'permission-denied' ? 'Only payroll admins can add pay plans.' : e.message }); }
    finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onOpenChange={o => !o && onClose()}>
      <DialogContent keepInput className="sm:max-w-md">
        <DialogHeader className="text-left">
          <DialogTitle>{editing ? `Edit pay plan — ${editing.personName}` : 'Add pay plan'}</DialogTitle>
          <DialogDescription>{editing ? 'Changes apply to weeks not recorded yet; recorded weeks keep what was paid.' : 'A weekly amount for someone, tracked week by week.'}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {!editing && <div className="space-y-1.5"><Label className="text-[12px]">Person</Label>
            <Select value={personId} onValueChange={setPersonId}><SelectTrigger className="h-10"><SelectValue placeholder="Choose…" /></SelectTrigger>
              <SelectContent className="max-h-[300px]">{people.map(p => <SelectItem key={p.id} value={p.id}>{p.name || p.email}</SelectItem>)}</SelectContent></Select>
          </div>}
          {!editing && <div className="space-y-1.5"><Label className="text-[12px]">Type</Label>
            <Select value={kind} onValueChange={v => setKind(v as StaffPayPlan['kind'])}><SelectTrigger className="h-10"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="recurring">Every week (e.g. a weekly bonus)</SelectItem>
                <SelectItem value="installment">A total paid / deducted a set amount each week</SelectItem>
                <SelectItem value="balance">A balance paid in any amounts, whenever</SelectItem>
              </SelectContent></Select>
          </div>}
          {kind !== 'recurring' && <div className="space-y-1.5"><Label className="text-[12px]">Who owes</Label>
            <Select value={direction} onValueChange={v => setDirection(v as 'we_owe' | 'they_owe')}><SelectTrigger className="h-10"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="we_owe">We owe them (we pay it out)</SelectItem>
                <SelectItem value="they_owe">They owe us (paid back / deducted)</SelectItem>
              </SelectContent></Select>
          </div>}
          <div className="space-y-1.5"><Label className="text-[12px]">Name</Label>
            <Input className="h-10" placeholder={kind === 'installment' ? 'App build' : kind === 'balance' ? 'Tool advance' : 'Weekly bonus'} value={label} onChange={e => setLabel(e.target.value)} /></div>
          <div className="grid grid-cols-2 gap-3">
            {kind !== 'balance' && <div className="space-y-1.5"><Label className="text-[12px]">Each week ($)</Label><Input type="number" inputMode="decimal" className="h-10 font-mono" value={weekly} onChange={e => setWeekly(e.target.value)} /></div>}
            {kind !== 'recurring' && <div className="space-y-1.5"><Label className="text-[12px]">Total owed ($)</Label><Input type="number" inputMode="decimal" className="h-10 font-mono" value={total} onChange={e => setTotal(e.target.value)} /></div>}
          </div>
          <div className="space-y-1.5"><Label className="text-[12px]">Starts the week of</Label>
            <Input type="date" className="h-10" value={startIso} onChange={e => { const [y, m, d] = e.target.value.split('-'); if (y) setStart(`${m}-${d}-${y}`); }} />
            <p className="text-[11px] text-text-muted">Any day that week — it's set to that Monday.</p></div>
          <div className="space-y-1.5"><Label className="text-[12px]">Notes (optional)</Label>
            <Input className="h-10" value={notes} onChange={e => setNotes(e.target.value)} placeholder="e.g. Raise approved 11/2026" /></div>
          {kind === 'installment' && Number(weekly) > 0 && Number(total) > 0 && (
            <p className="text-[12px] text-text-muted">{Math.ceil(Number(total) / Number(weekly))} weeks at {money(Number(weekly))}.</p>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={!ok || busy}>{busy && <Loader2 size={13} className="mr-1.5 animate-spin" />} {editing ? 'Save changes' : 'Add plan'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RecordPaidDialog({ rec, onClose, by }: { rec: { plan: StaffPayPlan; week: PlanWeek; banked: number } | null; onClose: () => void; by: string }) {
  const { toast } = useToast();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (rec) { setAmount(String(rec.week.scheduled)); setNote(''); } }, [rec]);
  if (!rec) return null;
  const save = async (status: 'paid' | 'skipped') => {
    setBusy(true);
    try {
      const paid = Number(amount) || 0;
      await recordStaffPayWeek(rec.plan, rec.week.weekOf, rec.week.paused ? paid : rec.week.scheduled, status, paid, by, note);
      toast({ title: status === 'paid' ? 'Recorded as paid' : 'Skipped — banked as owed' });
      onClose();
    } catch (e: any) { toast({ variant: 'destructive', title: 'Could not record', description: e.message }); }
    finally { setBusy(false); }
  };
  return (
    <Dialog open={!!rec} onOpenChange={o => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader className="text-left">
          <DialogTitle>{rec.plan.personName} · {rec.plan.label}</DialogTitle>
          <DialogDescription>
            Week of {displayDate(rec.week.weekOf)} · {rec.week.paused ? 'paused' : `${money(rec.week.scheduled)} due`}
            {rec.banked > 0 ? ` · ${money(rec.banked)} behind` : ''}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5"><Label className="text-[12px]">Amount actually paid</Label>
            <Input type="number" inputMode="decimal" className="h-10 font-mono" value={amount} onChange={e => setAmount(e.target.value)} /></div>
          {rec.banked > 0 && (
            <Button type="button" size="sm" variant="outline" className="h-8" onClick={() => setAmount(String(Math.round((rec.week.scheduled + rec.banked) * 100) / 100))}>
              Catch up all missed ({money(rec.week.scheduled + rec.banked)})
            </Button>
          )}
          <p className="text-[11px] text-text-muted">{rec.week.paused
            ? 'Only the amount you record is applied to this paused week.'
            : 'Less than due banks the difference; more than due pays the bank down.'}</p>
          <div className="space-y-1.5"><Label className="text-[12px]">Note (optional)</Label><Input className="h-10" value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. paid with the 11/7 check" /></div>
        </div>
        <DialogFooter className="gap-2">
          {rec.week.paused
            ? <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            : <Button variant="outline" disabled={busy} onClick={() => save('skipped')}>Skip week</Button>}
          <Button className="bg-text-green hover:bg-text-green/90 text-on-positive" disabled={busy || !(Number(amount) > 0)} onClick={() => save('paid')}>
            {busy && <Loader2 size={13} className="mr-1.5 animate-spin" />} Record paid
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The signed-in person's own plans — so they can see what was paid, skipped and is still owed. */
export function MyStaffPay({ userId }: { userId: string }) {
  const [plans, setPlans] = useState<StaffPayPlan[]>([]);
  const [entries, setEntries] = useState<StaffPayEntry[]>([]);
  useEffect(() => {
    if (!userId) return;
    const u1 = onSnapshot(query(collection(db, 'staffPayPlans'), where('personId', '==', userId)), s => setPlans(s.docs.map(d => ({ ...d.data(), id: d.id } as StaffPayPlan))), () => setPlans([]));
    const u2 = onSnapshot(query(collection(db, 'staffPayEntries'), where('personId', '==', userId)), s => setEntries(s.docs.map(d => ({ ...d.data(), id: d.id } as StaffPayEntry))), () => setEntries([]));
    return () => { u1(); u2(); };
  }, [userId]);
  const current = reportingWeekOf();
  if (!plans.length) return null;
  return (
    <div className="space-y-3">
      {plans.map(plan => {
        const s = summarizePlan(plan, entries, current);
        return (
          <div key={plan.id} className={staffBankCard}>
            <div>
              <p className="text-[14px] font-semibold text-text-primary">{plan.label}</p>
              <p className="text-[12px] text-text-muted">{planKindLabel(plan)}{s.done ? ' · paid in full' : !plan.active ? ' · paused' : ''}</p>
            </div>
            <PlanTotals plan={plan} s={s} />
            {plan.kind === 'balance' ? (
              <div className="space-y-1 text-[12px]">
                {balancePayments(s).slice(0, 12).map(e => (
                  <p key={e.id} className="text-text-secondary">
                    {money(e.paid)} {plan.direction === 'they_owe' ? 'received' : 'paid'} · week of {displayDate(e.weekOf)}
                  </p>
                ))}
              </div>
            ) : <EarningsWeekHistory weeks={s.weeks} current={current} planLabel={plan.label} />}
          </div>
        );
      })}
    </div>
  );
}

const RECENT_EARNINGS_WEEKS = 4;

function EarningsWeekHistory({ weeks, current, planLabel }: { weeks: PlanWeek[]; current: string; planLabel: string }) {
  const [open, setOpen] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const listId = useId();
  if (!weeks.length) return null;

  const visibleWeeks = showAll ? weeks : weeks.slice(0, RECENT_EARNINGS_WEEKS);
  return (
    <details open={open} onToggle={event => setOpen(event.currentTarget.open)} className="group rounded-lg border border-brand-purple/30 bg-brand-purple/5">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-2 text-[12px] font-semibold text-text-primary [&::-webkit-details-marker]:hidden">
        <ChevronRight size={14} aria-hidden="true" className="shrink-0 group-open:rotate-90" />
        Payment history
      </summary>
      <div
        id={listId}
        role={showAll ? 'region' : undefined}
        aria-label={showAll ? `${planLabel} payment history` : undefined}
        tabIndex={showAll ? 0 : undefined}
        className={cn('divide-y divide-brand-purple/20 border-t border-brand-purple/20', showAll && 'max-h-64 overflow-y-auto')}
      >
        {visibleWeeks.map(w => (
          <div key={w.weekOf} className="flex flex-wrap items-center gap-2 px-3 py-2 text-[12px]">
            <span className="flex-1 min-w-[120px] text-text-primary">Week of {displayDate(w.weekOf)}</span>
            <span className="font-mono font-semibold text-text-primary">{w.entry ? money(w.entry.status === 'paid' ? w.entry.paid : 0) : '—'}</span>
            <WeekChip w={w} current={w.weekOf === current} />
          </div>
        ))}
      </div>
      {weeks.length > RECENT_EARNINGS_WEEKS && (
        <div className="flex justify-end border-t border-brand-purple/20 px-3 py-1">
          <Button type="button" size="sm" variant="ghost" className="h-8 px-2 text-[12px]"
            aria-controls={listId} aria-expanded={showAll} onClick={() => setShowAll(value => !value)}>
            {showAll ? 'Show fewer' : 'Show all'}
          </Button>
        </div>
      )}
    </details>
  );
}

/** Pay any amount out of what's banked / still owed — not tied to a week's fixed amount. */
function BankPayDialog({ rec, onClose, by }: { rec: { plan: StaffPayPlan; max: number } | null; onClose: () => void; by: string }) {
  const { toast } = useToast();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (rec) { setAmount(''); setNote(''); } }, [rec]);
  const n = Number(amount) || 0;
  const over = !!rec && n > rec.max + 0.004;
  const save = async () => {
    if (!rec) return;
    setBusy(true);
    try {
      await payFromBank(rec.plan, n, by, note);
      toast({ title: rec.plan.kind === 'balance' ? `${money(n)} recorded` : `${money(n)} paid from the bank`, description: `${rec.plan.personName} · ${rec.plan.label}` });
      onClose();
    } catch (e: any) { toast({ variant: 'destructive', title: 'Could not record', description: e?.code === 'permission-denied' ? 'Only payroll admins can record pay.' : e.message }); }
    finally { setBusy(false); }
  };
  return (
    <Dialog open={!!rec} onOpenChange={o => !o && onClose()}>
      <DialogContent keepInput className="sm:max-w-sm">
        <DialogHeader className="text-left">
          <DialogTitle>{rec?.plan.kind === 'balance' ? (rec.plan.direction === 'they_owe' ? 'Record payment received' : 'Record payment') : 'Pay from bank'}</DialogTitle>
          <DialogDescription>{rec ? `${rec.plan.personName} · ${rec.plan.label} — ${money(rec.max)} ${rec.plan.kind === 'recurring' ? 'banked' : rec.plan.direction === 'they_owe' ? 'they still owe' : 'still owed'}.` : ''}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5"><Label className="text-[12px]">Amount paid ($)</Label>
            <Input type="number" inputMode="decimal" step="0.01" className="h-10 font-mono" value={amount} onChange={e => setAmount(e.target.value)} autoFocus />
            {rec && <button type="button" className="text-[11px] text-brand-red hover:underline" onClick={() => setAmount(String(rec.max))}>Pay it all ({money(rec.max)})</button>}
            {over && <p className="text-[11px] text-brand-red">That’s more than is owed ({money(rec!.max)}).</p>}
          </div>
          <div className="space-y-1.5"><Label className="text-[12px]">Note (optional)</Label>
            <Input className="h-10" value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Cash, Zelle 11/14" /></div>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={busy || n <= 0 || over}>{busy && <Loader2 size={13} className="mr-1.5 animate-spin" />} Record payout</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Change a recorded payment (or a week's paid amount) and its note. */
function EditEntryDialog({ rec, onClose, by }: { rec: { plan: StaffPayPlan; entry: StaffPayEntry } | null; onClose: () => void; by: string }) {
  const { toast } = useToast();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (rec) { setAmount(String(rec.entry.paid ?? 0)); setNote(rec.entry.note || ''); } }, [rec]);
  if (!rec) return null;
  const isWeek = rec.entry.kind !== 'bank_payout';
  const n = Number(amount);
  const save = async () => {
    setBusy(true);
    try {
      await updateStaffPayEntry(rec.plan, rec.entry, { paid: n, note }, by);
      toast({ title: 'Payment updated' });
      onClose();
    } catch (e: any) { toast({ variant: 'destructive', title: 'Could not save', description: e?.code === 'permission-denied' ? 'Only payroll admins can change pay.' : e.message }); }
    finally { setBusy(false); }
  };
  return (
    <Dialog open={!!rec} onOpenChange={o => !o && onClose()}>
      <DialogContent keepInput className="sm:max-w-sm">
        <DialogHeader className="text-left">
          <DialogTitle>Edit payment</DialogTitle>
          <DialogDescription>
            {rec.plan.personName} · {rec.plan.label} · {isWeek
              ? `week of ${displayDate(rec.entry.weekOf)}${rec.plan.kind === 'balance' ? '' : ` (${money(rec.entry.scheduled)} due)`}`
              : new Date(rec.entry.at).toLocaleDateString()}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5"><Label className="text-[12px]">Amount paid ($)</Label>
            <Input type="number" inputMode="decimal" step="0.01" className="h-10 font-mono" value={amount} onChange={e => setAmount(e.target.value)} autoFocus />
            {isWeek && <p className="text-[11px] text-text-muted">{rec.plan.kind === 'balance'
              ? '$0 marks the week skipped and restores the amount to the balance.'
              : '$0 marks the week skipped (banked as owed).'}</p>}
          </div>
          <div className="space-y-1.5"><Label className="text-[12px]">Note (optional)</Label>
            <Input className="h-10" value={note} onChange={e => setNote(e.target.value)} /></div>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={busy || !(n >= 0) || amount === ''}>{busy && <Loader2 size={13} className="mr-1.5 animate-spin" />} Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
