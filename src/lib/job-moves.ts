import { db } from './firebase';
import { arrayUnion, doc, runTransaction } from 'firebase/firestore';
import { makeAssignmentId } from './doc-ids';
import type { WeeklyLog, WeeklyLogItem, WorkOrder } from './types';
import { toUnassignedWorkOrder } from './jobs';
import { isLockedLog } from './weekly-log-core';

function clean(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(clean);
  return Object.fromEntries(Object.entries(value).filter(([,v]) => v !== undefined).map(([k,v]) => [k,clean(v)]));
}

function assertFresh(current: WorkOrder, expected: WorkOrder) {
  if (current.updatedAt !== expected.updatedAt || current.status !== expected.status ||
      (current.techId || null) !== (expected.techId || null) ||
      (current.assignedTechnicianId || null) !== (expected.assignedTechnicianId || null) ||
      JSON.stringify(current.history || []) !== JSON.stringify(expected.history || [])) {
    throw new Error('This job changed since you opened it. Refresh and review the current job before saving.');
  }
}

/** One source document can be claimed by only one transaction.
 * A friendly-ID counter reservation can leave gaps, never duplicate work. */
export async function movePoolJob(expected: WorkOrder, edits: Partial<WorkOrder>): Promise<string> {
  const id = await makeAssignmentId();
  const source = doc(db, 'workOrders', expected.id);
  const destination = doc(db, 'assignments', id);
  const now = new Date().toISOString();
  await runTransaction(db, async tx => {
    const live = await tx.get(source);
    if (!live.exists()) throw new Error('This job has already been moved or removed. Refresh the dispatch list.');
    const current = { ...live.data(), id: live.id } as WorkOrder;
    assertFresh(current, expected);
    if (current.assignedTechnicianId || current.techId || current.status !== 'unassigned') {
      throw new Error('This job is no longer unassigned. Refresh the dispatch list.');
    }
    const existing = await tx.get(destination);
    if (existing.exists()) throw new Error('Assignment ID conflict. Refresh and try again.');
    const tech = edits.assignedTechnicianId || edits.techId;
    if (!tech) throw new Error('Select a technician before assigning.');
    const { _src, ...data } = { ...current, ...edits } as WorkOrder & { _src?: string };
    tx.set(destination, clean({ ...data, id, workOrderId: current.id, techId: tech, assignedTechnicianId: tech,
      status: edits.status && edits.status !== 'unassigned' ? edits.status : 'assigned', assignedAt: now, updatedAt: now }) as Record<string, unknown>);
    tx.delete(source);
  });
  return id;
}

/** Preserve the existing reverse-migration normalization, and never overwrite
 * a pool record or move a changed assignment using stale edit state. */
export async function returnJobToPool(expected: WorkOrder, edits: Partial<WorkOrder>, history: NonNullable<WorkOrder['history']>, payroll?: { log: WeeklyLog; items: WeeklyLogItem[]; removedItemId: string; stamp: Record<string, unknown> }) {
  const source = doc(db, 'assignments', expected.id);
  await runTransaction(db, async tx => {
    const live = await tx.get(source);
    if (!live.exists()) throw new Error('This assignment was already moved or removed. Refresh the list.');
    const current = { ...live.data(), id: live.id } as WorkOrder;
    assertFresh(current, expected);
    const target = toUnassignedWorkOrder({ ...current, ...edits, updatedAt: new Date().toISOString() }, history);
    const destination = doc(db, 'workOrders', target.id);
    if ((await tx.get(destination)).exists()) throw new Error('A pool job already exists for this assignment. Review the duplicate before moving it.');
    if (payroll) {
      const logRef = doc(db, 'weeklyLogs', payroll.log.id);
      const snap = await tx.get(logRef);
      if (!snap.exists()) throw new Error('The payroll log no longer exists.');
      const currentLog = snap.data() as WeeklyLog;
      if (isLockedLog(currentLog) || JSON.stringify(currentLog.items || []) !== JSON.stringify(payroll.log.items || [])) {
        throw new Error('The payroll log changed or is locked. Refresh and review before moving the job.');
      }
      const removed = currentLog.items?.find(i => i.id === payroll.removedItemId);
      if (!removed || removed.workOrderId !== current.id || (payroll.items || []).some(i => i.id === removed.id)) {
        throw new Error('The selected payroll item no longer matches this assignment.');
      }
      tx.update(logRef, { items: clean(payroll.items), history: arrayUnion(clean(payroll.stamp)) });
    }
    tx.set(destination, clean(target) as Record<string, unknown>);
    tx.delete(source);
  });
}
