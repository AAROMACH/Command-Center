import { addWeeks, format, isValid, parse, startOfWeek } from 'date-fns';
import { collection, deleteDoc, doc, getDocs, query, setDoc, updateDoc, where, writeBatch } from 'firebase/firestore';
import { db } from './firebase';
import { reportingWeekOf } from './weekly-log-core';

/**
 * Staff pay plans — money the company pays a person on top of (or outside)
 * weekly job logs, tracked week by week so it can be verified:
 *  - recurring:   a set amount every week (e.g. a weekly bonus);
 *  - installment: a total paid down in weekly amounts (e.g. $2,000 for
 *                 building the app, or an advance deducted weekly);
 *  - balance:     a total with no schedule, paid in whatever amounts, whenever
 *                 ($400 one week, $200 the next, $57 after that).
 * Installments and balances have a direction: we owe them, or they owe us.
 * Each week payroll records Paid (with the amount actually paid) or Skipped.
 * A skipped (or short) week goes into the plan's bank — owed, not lost — and
 * paying more than scheduled later draws the bank down.
 * staffPayPlans/{id} and staffPayEntries/{planId}_{yyyymmdd}: payroll writes;
 * the person can read their own (firestore.rules).
 */

export type StaffPayPlan = {
  id: string;
  personId: string;
  personName: string;
  kind: 'recurring' | 'installment' | 'balance';
  /** Installment / balance: who owes whom. Missing = we owe them. */
  direction?: 'we_owe' | 'they_owe';
  /** e.g. "Weekly bonus", "App build ($2,000)". */
  label: string;
  /** Scheduled each week. */
  weeklyAmount: number;
  /** Installment / balance: the full amount owed. */
  total?: number | null;
  /** First week ('MM-dd-yyyy', a Monday). */
  startWeek: string;
  active: boolean;
  /** Paused stretches: weeks from `from` up to (not including) `to` owe
   *  nothing. An open pause has no `to`. */
  pauses?: { from: string; to?: string | null }[] | null;
  notes?: string | null;
  createdAt: string;
  createdBy: string;
};

export type StaffPayEntry = {
  id: string;
  planId: string;
  personId: string;
  weekOf: string;
  /** What was due that week (scheduled amount, for an installment capped at what's left). */
  scheduled: number;
  /** What was actually paid (0 when skipped). */
  paid: number;
  status: 'paid' | 'skipped';
  /** A one-off payout of any amount against what's banked/owed, not tied to a week's schedule. */
  kind?: 'week' | 'bank_payout';
  note?: string | null;
  by: string;
  at: string;
  editedAt?: string;
};

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const toDate = (w: string) => parse(w.replaceAll('/', '-'), /^\d{4}-/.test(w) ? 'yyyy-MM-dd' : 'MM-dd-yyyy', new Date());
const paidForEntry = (entry?: StaffPayEntry | null) => entry?.status === 'paid' ? entry.paid || 0 : 0;
export const weekKey = (w: string) => format(toDate(w), 'yyyyMMdd');
export const mondayOf = (d: Date) => format(startOfWeek(d, { weekStartsOn: 1 }), 'MM-dd-yyyy');
export const entryId = (planId: string, weekOf: string) => `${planId}_${weekKey(weekOf)}`;

export type PlanWeek = { weekOf: string; scheduled: number; entry: StaffPayEntry | null };
export type PlanSummary = {
  weeks: PlanWeek[];            // newest first, start → this week
  thisWeek: PlanWeek | null;
  paidTotal: number;
  /** Skipped or short weeks not yet caught up (recurring and installment). */
  banked: number;
  /** Past weeks with nothing recorded — payroll still needs to mark them. */
  unrecorded: PlanWeek[];
  /** Installment only. */
  remaining: number | null;
  /** One-off payouts from the bank, newest first. */
  bankPayouts: StaffPayEntry[];
  done: boolean;
};

/**
 * Week-by-week view of a plan through the current week. An installment's
 * schedule stops once what's been paid plus what's scheduled reaches the total.
 */
export function summarizePlan(plan: StaffPayPlan, entries: StaffPayEntry[], currentWeek = reportingWeekOf()): PlanSummary {
  const mine = entries.filter(e => e.planId === plan.id && e.personId === plan.personId);
  const bankPayouts = mine.filter(e => e.kind === 'bank_payout').sort((a, b) => b.at.localeCompare(a.at));
  const bankPaid = r2(bankPayouts.reduce((t, e) => t + (e.paid || 0), 0));
  const byWeek = new Map<string, StaffPayEntry>();
  for (const entry of mine) {
    if (entry.kind === 'bank_payout') continue;
    const date = toDate(entry.weekOf);
    if (!isValid(date)) continue;
    const week = format(date, 'MM-dd-yyyy');
    const previous = byWeek.get(week);
    const canonicalId = entryId(plan.id, week);
    if (!previous || entry.id === canonicalId ||
        (previous.id !== canonicalId && (entry.editedAt || entry.at) > (previous.editedAt || previous.at))) {
      byWeek.set(week, entry);
    }
  }
  const weeks: PlanWeek[] = [];
  const end = toDate(currentWeek);
  let scheduledSoFar = 0;
  // A balance has no weekly schedule: only the payments recorded against it.
  for (let d = toDate(plan.startWeek), i = 0; plan.kind !== 'balance' && d <= end && i < 520; d = addWeeks(d, 1), i++) {
    const weekOf = format(d, 'MM-dd-yyyy');
    // Paused weeks owe nothing (an installment just continues after the pause).
    if (isPausedWeek(plan, weekOf) && !byWeek.has(weekOf)) continue;
    let scheduled = plan.weeklyAmount;
    if (plan.kind === 'installment' && plan.total != null) {
      scheduled = r2(Math.max(0, Math.min(plan.weeklyAmount, plan.total - scheduledSoFar)));
      if (scheduled <= 0 && !byWeek.has(weekOf)) break;
    }
    scheduledSoFar = r2(scheduledSoFar + scheduled);
    weeks.push({ weekOf, scheduled, entry: byWeek.get(weekOf) || null });
  }
  // Entries recorded for weeks outside the schedule still count.
  byWeek.forEach((e, w) => { if (!weeks.some(x => x.weekOf === w)) weeks.push({ weekOf: w, scheduled: e.scheduled, entry: e }); });
  weeks.sort((a, b) => weekKey(b.weekOf).localeCompare(weekKey(a.weekOf)));

  const recorded = weeks.filter(w => w.entry);
  const paidTotal = r2(recorded.reduce((s, w) => s + paidForEntry(w.entry), 0) + bankPaid);
  const banked = r2(Math.max(0, recorded.reduce((s, w) => s + (w.entry!.scheduled - paidForEntry(w.entry)), 0) - bankPaid));
  const remaining = plan.kind !== 'recurring' && plan.total != null ? r2(Math.max(0, plan.total - paidTotal)) : null;
  return {
    weeks,
    thisWeek: weeks.find(w => w.weekOf === currentWeek) || null,
    paidTotal, banked,
    unrecorded: weeks.filter(w => !w.entry && w.weekOf !== currentWeek && w.scheduled > 0),
    remaining, bankPayouts,
    done: remaining != null && remaining <= 0,
  };
}

export async function createStaffPayPlan(p: Omit<StaffPayPlan, 'id' | 'createdAt'>): Promise<string> {
  const ref = doc(collection(db, 'staffPayPlans'));
  const plan: StaffPayPlan = {
    ...p, id: ref.id, startWeek: mondayOf(toDate(p.startWeek)),
    total: p.kind !== 'recurring' ? r2(Number(p.total) || 0) : null,
    weeklyAmount: p.kind === 'balance' ? 0 : r2(p.weeklyAmount),
    direction: p.kind === 'recurring' ? undefined : (p.direction || 'we_owe'),
    createdAt: new Date().toISOString(),
  };
  await setDoc(ref, JSON.parse(JSON.stringify(plan)));
  return ref.id;
}

/** Is this week inside one of the plan's pauses? An old paused plan with no
 *  recorded pauses counts as paused from the current week on. */
export function isPausedWeek(plan: StaffPayPlan, weekOf: string): boolean {
  const k = weekKey(weekOf);
  const pauses = plan.pauses?.length ? plan.pauses : (!plan.active ? [{ from: reportingWeekOf(), to: null }] : []);
  return pauses.some(p => k >= weekKey(p.from) && (!p.to || k < weekKey(p.to)));
}

/** Pause from this week on, or resume from this week (paused weeks stay owed-nothing). */
export async function setStaffPayPaused(plan: StaffPayPlan, paused: boolean): Promise<void> {
  const week = reportingWeekOf();
  const pauses = [...(plan.pauses || [])];
  if (paused) pauses.push({ from: week, to: null });
  else {
    const open = pauses.findIndex(p => !p.to);
    if (open >= 0) pauses[open] = { ...pauses[open], to: week };
    else if (!plan.active) pauses.push({ from: week, to: week }); // old pause with no record: nothing to backfill
  }
  await updateDoc(doc(db, 'staffPayPlans', plan.id), { active: !paused, pauses: JSON.parse(JSON.stringify(pauses)) });
}

/** Edit a plan. Weeks already recorded keep what was scheduled/paid then; new amounts apply to weeks not yet recorded. */
export const updateStaffPayPlan = (id: string, patch: Partial<Pick<StaffPayPlan, 'label' | 'weeklyAmount' | 'total' | 'active' | 'notes' | 'startWeek' | 'direction'>>) =>
  updateDoc(doc(db, 'staffPayPlans', id), JSON.parse(JSON.stringify({
    ...patch,
    ...(patch.startWeek ? { startWeek: mondayOf(toDate(patch.startWeek)) } : {}),
    ...(patch.weeklyAmount != null ? { weeklyAmount: r2(patch.weeklyAmount) } : {}),
    ...(patch.total != null ? { total: r2(patch.total) } : {}),
  })));

/** Record a week: Paid (with the amount actually paid — more than scheduled catches up the bank) or Skipped. */
export async function recordStaffPayWeek(plan: StaffPayPlan, weekOf: string, scheduled: number, status: 'paid' | 'skipped', paid: number, by: string, note?: string): Promise<void> {
  const week = format(toDate(weekOf), 'MM-dd-yyyy');
  const e: StaffPayEntry = {
    id: entryId(plan.id, week), planId: plan.id, personId: plan.personId, weekOf: week,
    scheduled: r2(scheduled), paid: status === 'skipped' ? 0 : r2(Math.max(0, paid)), status,
    note: note?.trim() || null, by, at: new Date().toISOString(),
  };
  await setDoc(doc(db, 'staffPayEntries', e.id), JSON.parse(JSON.stringify(e)));
}

/** Pay any amount out of what's banked (recurring) or still owed (installment), with a note. */
export async function payFromBank(plan: StaffPayPlan, amount: number, by: string, note?: string): Promise<void> {
  const paid = r2(Number(amount) || 0);
  if (paid <= 0) throw new Error('Enter an amount above $0.');
  const at = new Date().toISOString();
  const e: StaffPayEntry = {
    id: `${plan.id}_bank_${Date.now().toString(36)}`, planId: plan.id, personId: plan.personId, weekOf: reportingWeekOf(),
    scheduled: 0, paid, status: 'paid', kind: 'bank_payout', note: note?.trim() || null, by, at,
  };
  await setDoc(doc(db, 'staffPayEntries', e.id), JSON.parse(JSON.stringify(e)));
}

/** Change a recorded payment / week: the amount actually paid and the note. */
export async function updateStaffPayEntry(entry: StaffPayEntry, patch: { paid: number; note?: string | null }, by: string): Promise<void> {
  const paid = r2(Math.max(0, Number(patch.paid) || 0));
  await updateDoc(doc(db, 'staffPayEntries', entry.id), JSON.parse(JSON.stringify({
    paid,
    // A week edited to $0 reads as skipped (banked); above $0 as paid.
    ...(entry.kind === 'bank_payout' ? {} : { status: paid > 0 ? 'paid' : 'skipped' }),
    note: patch.note?.trim() || null,
    editedBy: by, editedAt: new Date().toISOString(),
  })));
}

/** Remove a recorded payment / week. A deleted week goes back to "not recorded". */
export const deleteStaffPayEntry = (entryId: string) => deleteDoc(doc(db, 'staffPayEntries', entryId));

/** Delete a plan and everything recorded on it. */
export async function deleteStaffPayPlan(planId: string): Promise<void> {
  const snap = await getDocs(query(collection(db, 'staffPayEntries'), where('planId', '==', planId)));
  const ids = snap.docs.map(d => d.id);
  for (let i = 0; i < ids.length; i += 450) {
    const batch = writeBatch(db);
    ids.slice(i, i + 450).forEach(id => batch.delete(doc(db, 'staffPayEntries', id)));
    await batch.commit();
  }
  await deleteDoc(doc(db, 'staffPayPlans', planId));
}

// ── On a weekly log ───────────────────────────────────────────────────────

export type WeekDue = {
  plan: StaffPayPlan;
  /** Owed for this week under the plan's schedule. */
  scheduled: number;
  /** What payroll recorded, if they have. */
  entry: StaffPayEntry | null;
};

/**
 * What a person is owed outside their jobs for one week.
 *
 * Staff pay lived only in the Payroll settings panel, so paying it meant
 * leaving the log you were already approving, finding the person, and
 * remembering which week. Surfacing it on the log lets payroll tick it off
 * where they already are.
 *
 * Balance plans have no weekly schedule, so they are not due in any given
 * week and are left out; they are paid from the panel, against the balance.
 */
export function staffPayDueForWeek(
  plans: StaffPayPlan[],
  entries: StaffPayEntry[],
  personId: string,
  weekOf: string,
): WeekDue[] {
  if (!personId || !weekOf) return [];
  const date = toDate(weekOf);
  if (!isValid(date)) return [];
  const normalizedWeek = format(date, 'MM-dd-yyyy');
  return plans
    .filter(p => p.personId === personId && p.kind !== 'balance')
    // An inactive plan with nothing recorded owes nothing; one already paid
    // that week still shows, so the log says what happened.
    .map(plan => {
      const week = summarizePlan(plan, entries, normalizedWeek).thisWeek;
      return week ? { plan, scheduled: week.entry?.scheduled ?? week.scheduled, entry: week.entry } : null;
    })
    .filter((x): x is WeekDue => !!x)
    .filter(d => d.entry || (d.plan.active && d.scheduled > 0));
}

export type WeekDueTotals = { scheduled: number; paid: number; outstanding: number; openCount: number };

export function staffPayWeekTotals(due: WeekDue[]): WeekDueTotals {
  const scheduled = r2(due.reduce((t, d) => t + d.scheduled, 0));
  const paid = r2(due.reduce((t, d) => t + paidForEntry(d.entry), 0));
  return {
    scheduled,
    paid,
    outstanding: r2(Math.max(0, scheduled - paid)),
    // A skipped week is settled for the log's purposes: payroll decided.
    openCount: due.filter(d => !d.entry).length,
  };
}
