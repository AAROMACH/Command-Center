import { db } from './firebase';
import { doc, updateDoc, arrayUnion } from 'firebase/firestore';
import { movePoolJob } from './job-moves';
import type { WorkOrder } from './types';
import { moveJobLogOnSwap, type SwapLogMoveResult } from './weekly-log';

// Mutations that must behave identically no matter which admin view triggers
// them (Dispatch, Schedule, Assignments) so a change made in one reflects
// everywhere. Ownership of an assignment is keyed on `techId` — the tech portal
// queries `assignments where techId == uid` and Firestore rules enforce it — so
// every assign/swap writes BOTH `techId` and `assignedTechnicianId`.

export type AssignJobOptions = {
  /** The job being assigned (its current record). */
  job: WorkOrder & { _src?: 'workOrder' | 'assignment' };
  /** Which collection the job currently lives in. */
  source: 'workOrder' | 'assignment';
  techId: string;
  techName?: string;
  previousTechId?: string;
  previousTechName?: string;
  actorName?: string;
  /** Extra field edits (e.g. schedule date/time/notes) to apply in the same write. */
  extraFields?: Record<string, unknown>;
  /** Called with how the job's weekly-log entry moved on a reassignment. */
  onLogMove?: (result: SwapLogMoveResult) => void;
};

/**
 * Assign (or reassign) a job to a technician, keeping every view consistent.
 *  - A dispatched job (in `assignments`) is updated in place — `techId` and
 *    `assignedTechnicianId` both set, status → 'assigned', history appended.
 *  - An unassigned pool job (in `workOrders`) is MOVED: a new `assignments`
 *    doc is created (referencing the original via `workOrderId`) and the
 *    `workOrders` doc is deleted, matching the Dispatch assign flow.
 * Returns the assignment doc id (unchanged for in-place, new for a move).
 */
export async function assignJobToTechnician(opts: AssignJobOptions): Promise<string> {
  const { job, source, techId, techName, previousTechId, previousTechName, actorName, extraFields, onLogMove } = opts;
  const now = new Date().toISOString();
  const historyEntry = {
    type: previousTechId ? 'tech_swap' : 'tech_add',
    date: now,
    previousTechnicianId: previousTechId || null,
    previousTechnicianName: previousTechName || null,
    newTechnicianId: techId,
    newTechnicianName: techName || techId,
    details: previousTechId
      ? `Reassigned from ${previousTechName || 'unassigned'} to ${techName || techId}`
      : `Assigned to ${techName || techId}`,
    user: actorName || 'Admin',
  };

  const techFields = {
    assignedTechnicianId: techId,
    techId,
    technicianName: techName || '',
    // A completed job keeps its status when reassigned (e.g. correcting who
    // did the work) — resetting it to 'assigned' would pull it off payroll.
    status: job.status === 'completed' ? 'completed' as const : 'assigned' as const,
    updatedAt: now,
  };

  if (source === 'assignment') {
    await updateDoc(doc(db, 'assignments', job.id), {
      ...(extraFields || {}),
      ...techFields,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      history: arrayUnion(historyEntry as any),
    });
    // The job leaves the previous tech's views via techId; move its
    // weekly-log entry with it.
    const moved = await moveJobLogOnSwap({
      job: { ...job, status: techFields.status },
      fromTechIds: [previousTechId, (job as { techId?: string }).techId, job.assignedTechnicianId],
      toTechId: techId,
    });
    onLogMove?.(moved);
    return job.id;
  }

  // Pool workOrder → move into assignments (create the assignment, delete the WO).
  return movePoolJob(job, {
    ...(extraFields || {}),
    ...techFields,
    history: [...(job.history || []), historyEntry],
  });
}
