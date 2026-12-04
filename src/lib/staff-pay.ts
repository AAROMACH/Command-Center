import { addWeeks, format, isValid, parse, startOfWeek } from 'date-fns';
import { collection, deleteDoc, doc, getDocs, getDocsFromServer, query, runTransaction, serverTimestamp, setDoc, updateDoc, where, writeBatch } from 'firebase/firestore';
import { db } from './firebase';
import { payrollWeekKey, pickStaffBankLog, reportingWeekOf } from './weekly-log-core';
import type { WeeklyLog } from './types';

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

export type PlanWeek = { weekOf: string; scheduled: number; entry: StaffPayEntry | null; paused: boolean };
export type PlanSummary = {
  weeks: PlanWeek[];            // newest first, start → this week
  thisWeek: PlanWeek | null;
  paidTotal: number;
  /** Skipped or short weeks not yet caught up (recurring and installment). */
  banked: number;
  /** Past weeks with nothing recorded — payroll still needs to mark them. */
  unrecorded: PlanWeek[];
  /** Installment or balance only. */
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
  const bankPaid = r2(bankPayouts.reduce((t, e) => t + paidForEntry(e), 0));
  const byWeek = new Map<string, StaffPayEntry>();
  for (const entry of mine) {
    if (entry.kind === 'bank_payout') continue;
    const week = payrollWeekKey(entry.weekOf);
    if (!week) continue;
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
    const paused = isPausedWeek(plan, weekOf);
    const entry = byWeek.get(weekOf) || null;
    // Keep a paused week in history without scheduling a payment.
    if (paused && !entry) {
      weeks.push({ weekOf, scheduled: 0, entry, paused });
      continue;
    }
    let scheduled = plan.weeklyAmount;
    if (plan.kind === 'installment' && plan.total != null) {
      scheduled = r2(Math.max(0, Math.min(plan.weeklyAmount, plan.total - scheduledSoFar)));
      if (scheduled <= 0 && !entry) break;
    }
    scheduled = entry?.scheduled ?? scheduled;
    scheduledSoFar = r2(scheduledSoFar + scheduled);
    weeks.push({ weekOf, scheduled, entry, paused });
  }
  // Entries recorded for weeks outside the schedule still count.
  byWeek.forEach((e, w) => {
    if (!weeks.some(x => x.weekOf === w)) {
      weeks.push({ weekOf: w, scheduled: e.scheduled, entry: e, paused: isPausedWeek(plan, w) });
    }
  });
  weeks.sort((a, b) => weekKey(b.weekOf).localeCompare(weekKey(a.weekOf)));

  const recorded = weeks.filter(w => w.entry);
  const paidTotal = r2(recorded.reduce((s, w) => s + paidForEntry(w.entry), 0) + bankPaid);
  const banked = r2(Math.max(0, recorded.reduce((s, w) =>
    w.paused ? s : s + (w.entry!.scheduled - paidForEntry(w.entry)), 0) - bankPaid));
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
  const ref = doc(db, 'staffPayPlans', plan.id);
  await runTransaction(db, async tx => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists()) throw new Error('This pay plan no longer exists.');
    const current = snapshot.data() as StaffPayPlan;
    if (current.active === !paused) return;
    const pauses = current.pauses || [];
    tx.update(ref, {
      active: !paused,
      pauses: paused ? [...pauses, { from: week, to: null }] : pauses.map(p => p.to ? p : { ...p, to: week }),
    });
  });
}

/** Edit a plan. Weeks already recorded keep what was scheduled/paid then; new amounts apply to weeks not yet recorded. */
export const updateStaffPayPlan = (id: string, patch: Partial<Pick<StaffPayPlan, 'label' | 'weeklyAmount' | 'total' | 'active' | 'notes' | 'startWeek' | 'direction'>>) =>
  updateDoc(doc(db, 'staffPayPlans', id), JSON.parse(JSON.stringify({
    ...patch,
    ...(patch.startWeek ? { startWeek: mondayOf(toDate(patch.startWeek)) } : {}),
    ...(patch.weeklyAmount != null ? { weeklyAmount: r2(patch.weeklyAmount) } : {}),
    ...(patch.total != null ? { total: r2(patch.total) } : {}),
  })));

/** Serialize balance payments on the plan so simultaneous edits cannot exceed what is owed. */
async function writeBalancePayment(planId: string, id: string, change: (current: StaffPayEntry | null) => StaffPayEntry) {
  const planRef = doc(db, 'staffPayPlans', planId);
  const ref = doc(db, 'staffPayEntries', id);
  await runTransaction(db, async tx => {
    const planDoc = await tx.get(planRef);
    if (!planDoc.exists() || planDoc.data().kind !== 'balance') throw new Error('This balance plan no longer exists.');
    const plan = { ...planDoc.data(), id: planId } as StaffPayPlan;
    const entryDoc = await tx.get(ref);
    const next = change(entryDoc.exists() ? { ...entryDoc.data(), id } as StaffPayEntry : null);
    const snapshot = await getDocsFromServer(query(collection(db, 'staffPayEntries'), where('planId', '==', planId)));
    const entries = snapshot.docs.map(e => ({ ...e.data(), id: e.id }) as StaffPayEntry);
    const previous = summarizePlan(plan, entries).paidTotal;
    const paid = summarizePlan(plan, [...entries.filter(e => e.id !== id), next]).paidTotal;
    if (paid > Math.max(plan.total ?? 0, previous)) throw new Error('That payment exceeds the remaining balance.');
    tx.set(ref, next);
    tx.update(planRef, { balanceUpdatedAt: serverTimestamp() });
  });
}

/** Record a week: Paid (with the amount actually paid — more than scheduled catches up the bank) or Skipped. */
export async function recordStaffPayWeek(plan: StaffPayPlan, weekOf: string, scheduled: number, status: 'paid' | 'skipped', paid: number, by: string, note?: string): Promise<void> {
  const week = payrollWeekKey(weekOf);
  if (!week) throw new Error('Invalid payroll week.');
  const e: StaffPayEntry = {
    id: entryId(plan.id, week), planId: plan.id, personId: plan.personId, weekOf: week,
    scheduled: plan.kind === 'balance' ? 0 : r2(scheduled), paid: status === 'skipped' ? 0 : r2(Math.max(0, paid)), status,
    note: note?.trim() || null, by, at: new Date().toISOString(),
  };
  if (plan.kind === 'balance') {
    await writeBalancePayment(plan.id, e.id, current => {
      if (current) throw new Error('This week has already been recorded. Use Redo to edit it.');
      return e;
    });
  } else {
    const ref = doc(db, 'staffPayEntries', e.id);
    await runTransaction(db, async tx => {
      if ((await tx.get(ref)).exists()) throw new Error('This week has already been recorded. Edit the existing entry to change it.');
      tx.set(ref, e);
    });
  }
}

/** Pay any amount out of what's banked (recurring) or still owed (installment), with a note. */
export async function payFromBank(plan: StaffPayPlan, amount: number, by: string, note?: string): Promise<void> {
  const paid = r2(Number(amount) || 0);
  if (paid <= 0) throw new Error('Enter an amount above $0.');
  const at = new Date().toISOString();
  const e: StaffPayEntry = {
    id: doc(collection(db, 'staffPayEntries')).id, planId: plan.id, personId: plan.personId, weekOf: reportingWeekOf(),
    scheduled: 0, paid, status: 'paid', kind: 'bank_payout', note: note?.trim() || null, by, at,
  };
  if (plan.kind === 'balance') await writeBalancePayment(plan.id, e.id, () => e);
  else await setDoc(doc(db, 'staffPayEntries', e.id), e);
}

/** Change a recorded payment / week: the amount actually paid and the note. */
export async function updateStaffPayEntry(plan: StaffPayPlan, entry: StaffPayEntry, patch: { paid: number; note?: string | null }, by: string): Promise<void> {
  const paid = r2(Math.max(0, Number(patch.paid) || 0));
  const changes = {
    paid,
    // A week edited to $0 reads as skipped (banked); above $0 as paid.
    ...(entry.kind === 'bank_payout' ? {} : { status: paid > 0 ? 'paid' as const : 'skipped' as const }),
    note: patch.note?.trim() || null,
    editedBy: by, editedAt: new Date().toISOString(),
  };
  if (plan.kind === 'balance') {
    await writeBalancePayment(plan.id, entry.id, current => {
      if (!current) throw new Error('This payment was already cleared.');
      return { ...current, ...changes };
    });
  } else {
    await updateDoc(doc(db, 'staffPayEntries', entry.id), changes);
  }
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
  /** Balance plans have no weekly amount. */
  remainingBalance: number | null;
  /** Other balance payments recorded for this week in the Staff bank tab. */
  paidFromBank: number;
};

/**
 * What a person is owed outside their jobs for one week.
 *
 * Staff pay lived only in the Payroll settings panel, so paying it meant
 * leaving the log you were already approving, finding the person, and
 * remembering which week. Surfacing it on the log lets payroll tick it off
 * where they already are.
 *
 * Open balances can take a payment of any amount. Once settled, they only
 * appear on weeks where a payment was recorded.
 */
export function staffPayDueForWeek(
  plans: StaffPayPlan[],
  entries: StaffPayEntry[],
  personId: string,
  weekOf: string,
): WeekDue[] {
  if (!personId || !weekOf) return [];
  const normalizedWeek = payrollWeekKey(weekOf);
  if (!normalizedWeek) return [];
  const date = toDate(normalizedWeek);
  return plans
    .filter(p => p.personId === personId)
    .flatMap<WeekDue>(plan => {
      const summary = summarizePlan(plan, entries, normalizedWeek);
      const week = summary.thisWeek;
      const entry = week?.entry || null;
      if (plan.kind === 'balance') {
        const remainingBalance = summary.remaining ?? 0;
        const paidFromBank = r2(summary.bankPayouts.reduce((total, payment) =>
          total + (payrollWeekKey(payment.weekOf) === normalizedWeek ? paidForEntry(payment) : 0), 0));
        const canPay = remainingBalance > 0 && plan.active && date >= toDate(plan.startWeek) && !isPausedWeek(plan, normalizedWeek);
        if (!canPay && paidForEntry(entry) + paidFromBank === 0) return [];
        return [{ plan, entry, scheduled: 0, remainingBalance, paidFromBank }];
      }
      const remainingBalance = summary.remaining;
      if (plan.kind === 'installment' && !entry && !week?.scheduled) {
        const canCatchUp = (remainingBalance ?? 0) > 0 && plan.active &&
          date >= toDate(plan.startWeek) && !isPausedWeek(plan, normalizedWeek);
        return canCatchUp ? [{ plan, entry, scheduled: 0, remainingBalance, paidFromBank: 0 }] : [];
      }
      if (!week || (week.paused && paidForEntry(entry) === 0)) return [];
      if (!entry && (week.scheduled <= 0 || (!plan.active && !plan.pauses?.length))) return [];
      const scheduled = week.paused ? paidForEntry(entry) : week.scheduled;
      return [{ plan, entry, scheduled, remainingBalance, paidFromBank: 0 }];
    });
}

export type WeekDueTotals = { scheduled: number; paid: number; outstanding: number; openCount: number };

export function staffPayWeekTotals(due: WeekDue[]): WeekDueTotals {
  const scheduledPlans = due.filter(d => d.plan.kind !== 'balance' && (d.entry || d.remainingBalance !== 0));
  const scheduled = r2(scheduledPlans.reduce((t, d) => t + d.scheduled, 0));
  const scheduledPaid = scheduledPlans.reduce((t, d) => t + paidForEntry(d.entry), 0);
  const paid = r2(due.reduce((t, d) =>
    d.plan.kind === 'balance' && d.plan.direction === 'they_owe' ? t : t + paidForEntry(d.entry) + d.paidFromBank, 0));
  return {
    scheduled,
    paid,
    outstanding: r2(Math.max(0, scheduled - scheduledPaid)),
    // A skipped week is settled for the log's purposes: payroll decided.
    openCount: scheduledPlans.filter(d => d.scheduled > 0 && d.remainingBalance !== 0 && !d.entry).length,
  };
}

/** Recorded Staff bank counts once in the displayed weekly log totals. */
export function staffBankPaidByLog(
  logs: WeeklyLog[], plans: StaffPayPlan[], entries: StaffPayEntry[],
): Map<string, number> {
  const paidByLog = new Map<string, number>();
  const keyFor = (personId: string, week: string) => `${personId}/${week}`;
  const paidWeeks = new Set<string>();
  for (const entry of entries) {
    const week = payrollWeekKey(entry.weekOf);
    if (week && paidForEntry(entry) > 0) paidWeeks.add(keyFor(entry.personId, week));
  }
  const logsByWeek = new Map<string, WeeklyLog[]>();
  for (const log of logs) {
    const week = payrollWeekKey(log.weekOf);
    if (!week) continue;
    const key = keyFor(log.techId, week);
    if (!paidWeeks.has(key)) continue;
    const group = logsByWeek.get(key);
    if (group) group.push(log);
    else logsByWeek.set(key, [log]);
  }
  for (const group of logsByWeek.values()) {
    const log = pickStaffBankLog(group);
    const { paid } = staffPayWeekTotals(staffPayDueForWeek(plans, entries, log.techId, log.weekOf));
    if (paid > 0) paidByLog.set(log.id, paid);
  }
  return paidByLog;
}
