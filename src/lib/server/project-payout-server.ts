import 'server-only';
import type { Firestore, DocumentReference } from 'firebase-admin/firestore';
import { ID_PREFIXES } from '@/lib/constants';
import { isLockedLog, weekOfForScheduleDate } from '@/lib/weekly-log-core';
import type { ProjectDailyLog, ProjectPayout, WeeklyLog, WeeklyLogItem } from '@/lib/types';
import type { PayoutRequest, PayoutResult } from '@/lib/project-payout';

export class PayoutError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
const validId = (s: unknown): s is string => typeof s === 'string' && s.length > 0 && s.length <= 300 && !s.includes('/');
const dateValid = (s: unknown): s is string => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T12:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
const cents = (n: number) => Math.round(n * 100) / 100;
type Log = WeeklyLog & { ignoredDuplicate?: boolean; archived?: boolean };
type Group = { projectId: string; weekOf: string; workDate: string; sessions: string[]; hours: number; rate: number; amount: number; notes: string; role: ProjectPayout['role']; payType: ProjectPayout['payType'] };

/** A single transaction owns the payout, session claims, weekly claim, and corresponding items.
 * Existing legacy payout references are considered claims too; ambiguous history is held for review, not silently repaired.
 * The caller authenticates the admin and controls rate override permission. */
export async function createPayouts(fs: Firestore, input: PayoutRequest, actor: { id: string; name: string; canEditRate: boolean }): Promise<PayoutResult> {
  if (!validId(input.techId) || !['timesheet', 'manual'].includes(input.source)) throw new PayoutError('Invalid payout request.');
  if (input.source === 'timesheet' && (!Array.isArray(input.sessionIds) || !input.sessionIds.length || input.sessionIds.length > 100 || !input.sessionIds.every(validId))) throw new PayoutError('Select 1–100 timesheet sessions per request.');
  if (input.source === 'manual' && (!validId(input.projectId) || !validId(input.requestId) || !dateValid(input.workDate) || !['lead','crew'].includes(input.role) || !['fixed','hourly','percentage'].includes(input.payType) || typeof input.notes !== 'string' || !Number.isFinite(input.amount) || input.amount <= 0 || input.amount > 100000)) throw new PayoutError('Enter valid payout details and work date.');
  const techId = input.techId;
  return fs.runTransaction(async tx => {
    const counterRef = fs.doc('systemConfig/idCounters');
    const tech = await tx.get(fs.doc(`users/${techId}`));
    if (!tech.exists) throw new PayoutError('Technician not found.', 404);
    const history = await tx.get(fs.collection('projectPayouts').where('technicianId', '==', techId));
    const logSnap = await tx.get(fs.collection('weeklyLogs').where('techId', '==', techId));
    const logs = logSnap.docs.map(d => ({ ...d.data(), id: d.id } as Log));
    const prior = history.docs.map(d => ({ ...(d.data() as ProjectPayout), legacyId: d.data().id as string, id: d.id }));
    const groups = new Map<string, Group>();
    let alreadyClaimed = 0;
    const manualRef = input.source === 'manual' ? fs.doc(`projectPayoutRequests/${input.requestId}`) : null;
    const verifiedLink = (p: typeof prior[number]) => logs.some(l => l.id === p.weeklyLogId && l.items?.some(i => i.projectPayoutId === p.id));
    if (manualRef && input.source === 'manual') {
      const previous = await tx.get(manualRef);
      if (previous.exists) {
        if (previous.data()?.signature !== JSON.stringify(input) || previous.data()?.actorId !== actor.id) throw new PayoutError('This request key was already used. Start a new request.', 409);
        const old = prior.find(p => p.id === previous.data()?.payoutId);
        if (!old || !verifiedLink(old)) throw new PayoutError('Existing payout link needs payroll review.', 409);
        return { created: 0, alreadyClaimed: 1, hours: 0, weeks: [weekOfForScheduleDate(input.workDate)] };
      }
      const weekOf = weekOfForScheduleDate(input.workDate);
      groups.set(input.projectId, { projectId: input.projectId, weekOf, workDate: input.workDate, sessions: [], hours: 0, rate: 0, amount: cents(input.amount), notes: input.notes.slice(0, 2000), role: input.role, payType: input.payType });
    } else if (input.source === 'timesheet') {
      const ids = [...new Set(input.sessionIds)];
      const rate = input.rate ?? Number(tech.data()?.hourlyRate || 0);
      if (!Number.isFinite(rate) || rate <= 0 || rate > 100000) throw new PayoutError('A valid hourly rate is required.');
      if (!actor.canEditRate && rate !== Number(tech.data()?.hourlyRate || 0)) throw new PayoutError('You cannot override the hourly rate.', 403);
      for (const id of ids) {
        const s = await tx.get(fs.doc(`projectDailyLogs/${id}`));
        const claim = await tx.get(fs.doc(`projectPayoutSessionClaims/${id}`));
        const l = s.data() as ProjectDailyLog | undefined;
        if (!l || l.techId !== techId || !validId(l.projectId) || !l.checkOutTime || !dateValid(l.date) || !Number.isFinite(l.hoursWorked) || l.hoursWorked <= 0) throw new PayoutError(`Session ${id} is not a valid closed session for this technician.`);
        const historical = prior.filter(p => p.timesheetLogIds?.includes(id) || (l.id && p.timesheetLogIds?.includes(l.id)));
        if (historical.length > 1 || (historical.length && !verifiedLink(historical[0])) || (claim.exists && !historical.some(p => p.id === claim.data()?.payoutId))) throw new PayoutError(`Session ${id} has an ambiguous existing payout. Review its payroll records first.`,409);
        if (historical.length) { alreadyClaimed++; continue; }
        if (prior.some(p => p.projectId === l.projectId && p.payoutSource === 'timesheet' && !p.timesheetLogIds?.length)) throw new PayoutError('A legacy payout has no session IDs. Review it before adding more hours for this project.',409);
        const weekOf = weekOfForScheduleDate(l.date);
        const key = `${weekOf}/${l.projectId}`;
        const g = groups.get(key) || { projectId: l.projectId, weekOf, workDate: l.date, sessions: [], hours: 0, rate, amount: 0, notes: '', role: 'crew', payType: 'hourly' };
        g.sessions.push(id); g.hours += l.hoursWorked;
        if (l.date > g.workDate) g.workDate = l.date;
        groups.set(key, g);
      }
    }
    if (!groups.size) return { created: 0, alreadyClaimed, hours: 0, weeks: [] };
    const weeks = [...new Set([...groups.values()].map(g => g.weekOf))].sort((a,b) => new Date(a.replace(/-/g,'/')).getTime()-new Date(b.replace(/-/g,'/')).getTime());
    const counter = (await tx.get(counterRef)).data() || {};
    const counters: Record<string, number> = {};
    const nextId = (prefix: string) => {
      const n = counters[prefix] ?? Number(counter[prefix] || 0);
      counters[prefix] = n + 1;
      return `${prefix}-${String(n).padStart(3,'0')}`;
    };
    const targets = new Map<string, { ref: DocumentReference; log: Log; fresh: boolean }>();
    for (const weekOf of weeks) {
      const claimRef = fs.doc(`weeklyLogClaims/${techId}_${weekOf}`);
      const claim = await tx.get(claimRef);
      const candidates = logs.filter(l => l.weekOf === weekOf && !l.ignoredDuplicate);
      if (candidates.some(isLockedLog)) throw new PayoutError(`The week of ${weekOf} is approved or paid. Reopen it in Payroll audit first.`, 409);
      if (candidates.length > 1 || candidates.some(l => !['Draft','Submitted'].includes(l.status))) throw new PayoutError(`Resolve the existing weekly log for ${weekOf} before adding payouts.`,409);
      const log = candidates[0];
      if (claim.exists && log && claim.data()?.logId !== log.id) throw new PayoutError(`Weekly log claim for ${weekOf} needs review.`,409);
      if (claim.exists && !log && claim.data()?.logId && logs.some(l => l.id === claim.data()?.logId)) throw new PayoutError('Weekly log claim points to another or ignored log.',409);
      const id = log?.id || nextId(ID_PREFIXES.WEEKLY_LOG);
      targets.set(weekOf, { ref: fs.doc(`weeklyLogs/${id}`), log: log || { id, techId, weekOf, status: 'Draft', items: [], reimbursements: [], totalPayout: 0 }, fresh: !log });
    }
    const fresh = [...targets.values()].find(t => t.fresh);
    // Preserve queued corrections when this path opens the first Draft.
    const queued = fresh ? await tx.get(fs.collection('payrollAdjustments').where('techId','==',techId).where('status','==','queued')) : null;
    if (fresh && queued?.size) fresh.log.payAdjustments = queued.docs.map(d => ({ ...d.data(), id: d.id, status: 'applied', appliedLogId: fresh.log.id, appliedWeekOf: fresh.log.weekOf } as any));
    const projectNames = new Map<string,string>();
    for (const id of new Set([...groups.values()].map(g => g.projectId))) {
      const snap = await tx.get(fs.doc(`projects/${id}`));
      if (!snap.exists) throw new PayoutError(`Project ${id} not found.`,404);
      projectNames.set(id, String(snap.data()?.name || id));
    }
    // All reads complete before any writes.
    const now = new Date().toISOString();
    let hours = 0;
    for (const g of groups.values()) {
      if (input.source === 'timesheet') {
        g.hours = cents(g.hours); g.amount = cents(g.hours * g.rate);
        g.notes = `${projectNames.get(g.projectId)} · week of ${g.weekOf}: ${g.hours}h × $${g.rate}/hr${g.rate !== Number(tech.data()?.hourlyRate || 0) ? ` (rate overridden by ${actor.name})` : ''}`;
      }
      if (!Number.isFinite(g.amount) || g.amount <= 0 || g.amount > 100000) throw new PayoutError('Calculated amount is outside the supported range.');
      const id = nextId(ID_PREFIXES.PROJECT_PAYOUT);
      const target = targets.get(g.weekOf)!;
      const approved = input.source === 'timesheet' && input.approve === true;
      tx.create(fs.doc(`projectPayouts/${id}`), {
        id, projectId: g.projectId, technicianId: techId, technicianName: tech.data()?.name || '',
        role: g.role, payType: g.payType, payoutSource: input.source, amount: g.amount, notes: g.notes,
        ...(input.source === 'timesheet' ? { hoursWorked: g.hours, hourlyRate: g.rate, timesheetLogIds: g.sessions } : {}),
        status: approved ? 'approved' : 'pending', createdAt: now,
        ...(approved ? { approvedAt: now, approvedBy: actor.name } : {}),
        weeklyLogId: target.log.id, weekOf: g.weekOf,
      });
      for (const sessionId of g.sessions) tx.create(fs.doc(`projectPayoutSessionClaims/${sessionId}`), { payoutId: id, sessionId, techId, projectId: g.projectId, weekOf: g.weekOf });
      if (manualRef) tx.create(manualRef, { payoutId: id, signature: JSON.stringify(input), actorId: actor.id });
      const item: WeeklyLogItem = {
        id: nextId(ID_PREFIXES.WEEKLY_LOG_ITEM), workOrderId: g.projectId, source: 'project_payout',
        projectId: g.projectId, projectPayoutId: id, workDate: g.workDate, jobPay: g.amount,
        payoutAmount: g.amount, reimbursementAmount: 0, payNotes: g.notes,
        confirmationStatus: null, isComplete: false, isAdminReviewed: false,
      };
      target.log.items = [...(target.log.items || []), item];
      hours += g.hours;
    }
    for (const { ref, log, fresh } of targets.values()) {
      tx.set(fs.doc(`weeklyLogClaims/${techId}_${log.weekOf}`), { techId, weekOf: log.weekOf, logId: log.id });
      if (fresh) tx.create(ref, log);
      else tx.update(ref, { items: log.items });
    }
    if (fresh && queued) for (const d of queued.docs) {
      const update = { status: 'applied', appliedLogId: fresh.log.id, appliedWeekOf: fresh.log.weekOf };
      tx.update(d.ref, update);
      if (d.data().disputeId) tx.update(fs.doc(`payrollDisputes/${d.data().disputeId}`), { 'adjustment.status': update.status, 'adjustment.appliedLogId': update.appliedLogId, 'adjustment.appliedWeekOf': update.appliedWeekOf });
    }
    tx.set(counterRef, counters, { merge: true });
    return { created: groups.size, alreadyClaimed, hours: cents(hours), weeks };
  });
}
