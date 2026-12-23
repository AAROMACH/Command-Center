import type { Firestore } from 'firebase-admin/firestore';
import type { Project, ProjectDailyLog, ProjectPayout, Technician } from '../types';
import { isAdmin, isTech, isProjectManager } from '../permissions';
import { isAssignedManager, isOnProject } from '../project-access';
import { isAccountEnabled } from '../account-access';
import { localFields, hasUsableCoordinates, sessionDuration } from '../project-time';

export class ProjectActionError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}
function requireThat(ok: unknown, message: string, status = 409): asserts ok {
  if (!ok) throw new ProjectActionError(message, status);
}
function coordinates(input: any, prefix: 'checkIn' | 'checkOut') {
  return hasUsableCoordinates(input.lat, input.lng)
    ? { [prefix + 'Lat']: input.lat, [prefix + 'Lng']: input.lng }
    : {};
}
const closeKeys = ['name', 'client', 'clientId', 'location', 'onsiteContactName', 'onsiteContactPhone', 'scope',
  'siteAccessInstructions', 'startDate', 'startTime', 'estimatedDuration', 'projectBudget', 'estimatedHours'];
function sanitizedClosePatch(input: any): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const k of closeKeys) if (typeof input?.[k] === 'string' || (typeof input?.[k] === 'number' && Number.isFinite(input[k])) || input?.[k] === null) patch[k] = input[k];
  return patch;
}
function sumClosed(logs: ProjectDailyLog[]) {
  // Retain hours on historical rows that lack newer clock metadata.
  return logs.reduce((sum, l) => sum + (Number.isFinite(l.hoursWorked) && l.hoursWorked >= 0 ? l.hoursWorked : 0), 0);
}
function validateManual(input: any, timeZone: string) {
  const { date, checkInTime, checkOutDate, checkOutTime, checkInAt, checkOutAt } = input;
  const first = new Date(checkInAt), last = new Date(checkOutAt);
  requireThat(Number.isFinite(first.getTime()) && Number.isFinite(last.getTime()), 'Enter valid dates and times.', 400);
  const startLocal = localFields(first, timeZone), endLocal = localFields(last, timeZone);
  requireThat(startLocal.date === date && startLocal.time === checkInTime && endLocal.date === checkOutDate && endLocal.time === checkOutTime, 'Time-zone or date mismatch. Re-enter times.', 400);
  let duration;
  try { duration = sessionDuration(checkInAt, checkOutAt); } catch { throw new ProjectActionError('Check-out cannot precede check-in.', 400); }
  return { date, checkInTime, checkOutDate, checkOutTime, checkInAt, checkOutAt, timeZone, ...duration };
}

/** All time mutations and project completion serialize on the same project doc.
 * Read the complete project log set before writing: an old drifting total is
 * repaired from child records instead of applying another stale delta. */
export async function mutateProjectLifecycle(db: Firestore, uid: string, projectId: string, input: any) {
  requireThat(input && typeof input.action === 'string', 'Missing action.', 400);
  const pref = db.doc(`projects/${projectId}`);
  // Stable generated ID across Firestore transaction retries.
  const newLogRef = input.action === 'manual' && typeof input.entryId === 'string' && /^manual_[a-f0-9-]{36}$/.test(input.entryId)
    ? db.doc(`projectDailyLogs/${input.entryId}`) : db.collection('projectDailyLogs').doc();
  const now = new Date();
  let nowLocal: ReturnType<typeof localFields>;
  try { requireThat(typeof input.timeZone === 'string' && input.timeZone.length > 0, 'Missing time zone.', 400); nowLocal = localFields(now, input.timeZone); } catch { throw new ProjectActionError('Invalid time zone.', 400); }
  return db.runTransaction(async tx => {
    const [u, p, entries] = await Promise.all([
      tx.get(db.doc(`users/${uid}`)), tx.get(pref),
      tx.get(db.collection('projectDailyLogs').where('projectId', '==', projectId))
    ]);
    requireThat(u.exists && isAccountEnabled(u.data() as Technician), 'Account unavailable.', 403);
    requireThat(p.exists, 'Project not found.', 404);
    const user = u.data() as Technician;
    const project = { ...p.data(), id: projectId } as Project;
    const admin = isAdmin(user);
    const manager = admin || isProjectManager(user) || (isTech(user) && isAssignedManager(project, uid));
    const crew = isTech(user) && isOnProject(project, uid);
    const logs = entries.docs.map(d => ({ ...d.data(), id: d.id } as ProjectDailyLog));
    const log = logs.find(l => l.id === input.logId);
    const logRef = log ? db.doc(`projectDailyLogs/${log.id}`) : null;
    const open = (l: ProjectDailyLog) => !!l.checkInTime && !l.checkOutTime;
    if (input.action === 'close') {
      requireThat(manager, 'Project management permission required.', 403);
      requireThat(project.status !== 'completed', 'Project is already completed.');
      requireThat(!logs.some(open), 'Check out all active crew sessions before closing.');
      requireThat((project.phases || []).every(ph => (ph.tasks || []).every(t => t.isCompleted)), 'Complete remaining project tasks before closing.');
      tx.update(pref, { ...sanitizedClosePatch(input.patch), status: 'completed', actualHours: sumClosed(logs) });
      return { ok: true };
    }
    if (input.action === 'check-in') {
      requireThat(crew, 'Only assigned crew can check in.', 403);
      requireThat(project.status === 'active', 'Only active projects accept new check-ins.');
      requireThat(!logs.some(l => l.techId === uid && open(l)), 'You already have an active session.');
      const created = {
        id: newLogRef.id, projectId, techId: uid, date: nowLocal.date, checkInTime: nowLocal.time,
        checkInAt: now.toISOString(), timeZone: input.timeZone, ...coordinates(input, 'checkIn'),
        hoursWorked: 0, totalHours: '0h 0m', workSummary: '', taskIdsProgressed: [],
        taskIdsCompleted: [], phaseIdsWorked: [], materialsUsed: [], photoUrls: []
      };
      tx.create(newLogRef, created);
      tx.update(pref, { actualHours: sumClosed(logs) });
      return { ok: true, id: newLogRef.id };
    }
    if (input.action === 'check-out') {
      requireThat(log && logRef && isTech(user) && log.techId === uid, 'Your active session was not found.', 403);
      requireThat(open(log), 'This session is already closed.');
      const start = log.checkInAt || input.legacyCheckInAt;
      if (!log.checkInAt) {
        const fields = localFields(new Date(start), input.timeZone);
        requireThat(fields.date === log.date && fields.time === log.checkInTime, 'Legacy check-in needs office correction.', 400);
      }
      let duration; try { duration = sessionDuration(start, now.toISOString()); } catch { throw new ProjectActionError('Invalid check-in time; ask the office to correct it.', 400); }
      const end = localFields(now, log.timeZone || input.timeZone);
      const patch = { ...duration, checkInAt: start, checkOutAt: now.toISOString(), checkOutDate: end.date, checkOutTime: end.time, timeZone: log.timeZone || input.timeZone, ...coordinates(input, 'checkOut') };
      tx.update(logRef, patch);
      tx.update(pref, { actualHours: sumClosed(logs.map(l => l.id === log.id ? { ...l, ...patch } : l)) });
      return { ok: true };
    }

    requireThat(['manual', 'correct', 'delete'].includes(input.action), 'Unknown project action.', 400);
    // PMs retain manual entry while active; closed-clock edits/deletions are office-only.
    requireThat(manager && (input.action === 'manual' ? project.status !== 'completed' : admin), 'Office authorization required for time correction.', 403);
    if (input.action !== 'manual') {
      requireThat(log && logRef && !open(log), 'An active session must be checked out, not overwritten or deleted.');
      if (input.expected) requireThat(log.date === input.expected.date && log.techId === input.expected.techId
        && log.checkInTime === input.expected.checkInTime && log.checkOutTime === input.expected.checkOutTime
        && (log.checkOutDate || null) === (input.expected.checkOutDate || null)
        && (log.hoursWorked || 0) === (input.expected.hoursWorked || 0),
        'The session changed while you were editing. Reopen it before saving.');
    }
    // Payout records may explicitly reference a timesheet. Cover older
    // timesheet-derived rows without an ID list conservatively by technician.
    const payouts = await tx.get(db.collection('projectPayouts').where('projectId', '==', projectId));
    const locked = payouts.docs.map(d => d.data() as ProjectPayout).filter(p => p.status === 'approved' || p.status === 'paid' || p.weeklyLogId);
    if (log) {
      const claim = await tx.get(db.doc(`projectPayoutSessionClaims/${log.id}`));
      requireThat(!claim.exists, 'This time is claimed by a payout; resolve the payout before correcting it.');
    }
    if (log) requireThat(!locked.some(p => p.timesheetLogIds?.includes(log.id) || (p.technicianId === log.techId && p.payoutSource === 'timesheet' && !p.timesheetLogIds?.length)), 'This time is covered by an approved, paid or filed payout; resolve that payout first.');
    if (input.action === 'delete') {
      tx.delete(logRef!);
      tx.update(pref, { actualHours: sumClosed(logs.filter(l => l.id !== log!.id)) });
      return { ok: true };
    }
    const entry = input.entry;
    requireThat(entry && typeof entry.techId === 'string', 'Select a technician.', 400);
    if (!log || log.techId !== entry.techId) {
      const target = await tx.get(db.doc(`users/${entry.techId}`));
      requireThat(target.exists && isAccountEnabled(target.data() as Technician) && isTech(target.data() as Technician), 'Select an active technician.', 400);
    }
    const patch = { techId: entry.techId, ...validateManual(entry, input.timeZone) };
    if (input.action === 'manual') {
      const created = { ...patch, id: newLogRef.id, projectId, workSummary: typeof entry.workSummary === 'string' ? entry.workSummary : '', taskIdsProgressed: [], taskIdsCompleted: [], phaseIdsWorked: [], materialsUsed: [], photoUrls: [] };
      const existing = logs.find(l => l.id === newLogRef.id);
      if (existing) {
        requireThat(existing.techId === created.techId && existing.checkInAt === created.checkInAt && existing.checkOutAt === created.checkOutAt, 'This manual entry ID is already used; reopen the form.');
        return { ok: true };
      }
      tx.create(newLogRef, created);
      tx.update(pref, { actualHours: sumClosed([...logs, created]) });
    } else {
      // Never overwrite field evidence/notes with an old editor snapshot.
      tx.update(logRef!, patch);
      tx.update(pref, { actualHours: sumClosed(logs.map(l => l.id === log!.id ? { ...l, ...patch } : l)) });
    }
    return { ok: true };
  });
}
