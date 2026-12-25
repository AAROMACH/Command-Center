import type { WorkOrder, AssignmentTimeLog } from './types';
import type { RoleLike } from './permissions';
import { hasPermission, isAdmin } from './permissions';
import { helperProgressOf } from './helper-progress';
import { assignedTechOf } from './weekly-log-core';

export type CorrectedSiteSession = { in: string; out: string };
export type SiteTimeCorrection = {
  sessions: CorrectedSiteSession[];
  revision: string;
  correctedAt: string;
  sourceClock: string;
};

/** Corrections are accounting-time evidence, never a fabricated GPS event or
 * a rewrite of the original arrival/departure. They do not modify pay. */
export const canCorrectSiteTime = (user: (RoleLike & {accountStatus?: string; approvalStatus?: string}) | null | undefined) =>
  !!user && user.accountStatus !== 'inactive' && !['pending', 'denied'].includes(user.approvalStatus || '')
  && isAdmin(user) && (hasPermission(user, 'admin.assignments.manage') || hasPermission(user, 'admin.financials.approve_pay_changes'));

export function canCorrectTechTime(job: Partial<WorkOrder>, techId: string): boolean {
  const lead = assignedTechOf(job);
  if (lead === techId) return job.status === 'completed';
  if (!job.additionalTechnicianIds?.includes(techId)) return false;
  // A legacy helper on a completed job can be corrected; an explicitly active
  // helper may still be on site even after the lead completed.
  return helperProgressOf(job, techId).status === 'completed';
}

export function validSiteSessions(value: unknown, now = Date.now()): value is CorrectedSiteSession[] {
  if (!Array.isArray(value) || !value.length || value.length > 50) return false;
  let previousEnd = -Infinity;
  const instant = (s: unknown) => typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s)
    && Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s;
  for (const row of value) {
    if (!row || !instant(row.in) || !instant(row.out)) return false;
    const start = Date.parse(row.in), end = Date.parse(row.out);
    if (start < previousEnd || end <= start || end > now || start < Date.UTC(2000, 0, 1)) return false;
    previousEnd = end;
  }
  return true;
}

export function correctedSiteMinutes(sessions: CorrectedSiteSession[]): number {
  return sessions.reduce((n, s) => n + Math.round((Date.parse(s.out) - Date.parse(s.in)) / 60000), 0);
}

export function siteClockKey(job: Partial<WorkOrder>, techId: string): string {
  const clock = assignedTechOf(job) === techId ? job : helperProgressOf(job, techId);
  return JSON.stringify([clock.checkInAt || '', clock.checkOutAt || '']);
}

/** Only currently completed jobs use corrections; a reopened job keeps its
 * unmodified raw timing while it is underway. Each technician is independent. */
export function activeCorrection(job: Partial<WorkOrder>, techId: string): SiteTimeCorrection | undefined {
  const map = job.siteTimeCorrections;
  const correction = map && Object.prototype.hasOwnProperty.call(map, techId) ? map[techId] : undefined;
  const effectiveJob = job.status === 'archived' && job.previousStatus === 'completed' ? { ...job, status: 'completed' as const } : job;
  return canCorrectTechTime(effectiveJob, techId) && correction && correction.sourceClock === siteClockKey(job, techId) && validSiteSessions(correction.sessions) ? correction : undefined;
}

/** Same source for billing and payroll's informational on-site reference.
 * Keep uncorrected technicians and unrelated jobs' trip records intact.
 * A scoped technician view must never sum coworkers' time. */
export function applySiteCorrections(raw: AssignmentTimeLog[], jobs: Partial<WorkOrder>[], onlyTechId?: string): AssignmentTimeLog[] {
  let result = raw.filter(s => !onlyTechId || s.techId === onlyTechId);
  for (const job of jobs) {
    if (!job.id) continue;
    for (const techId of Object.keys(job.siteTimeCorrections || {})) {
      if (onlyTechId && techId !== onlyTechId) continue;
      const corrected = activeCorrection(job, techId);
      if (!corrected) continue;
      result = result.filter(s => !(s.techId === techId && s.workOrderId === job.id));
      result.push(...corrected.sessions.map((s, index) => ({
        id: `correction:${job.id}:${techId}:${index}`, workOrderId: job.id!, techId,
        checkInTime: s.in, checkOutTime: s.out, minutesWorked: correctedSiteMinutes([s]),
        location: '', // correction never implies a new GPS fix
      })));
    }
  }
  return result.sort((a, b) => b.checkInTime.localeCompare(a.checkInTime));
}
