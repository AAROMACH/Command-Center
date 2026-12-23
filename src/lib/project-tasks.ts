import { doc, runTransaction, type Firestore } from 'firebase/firestore';
import type { Project, Task } from './types';

/** Apply a task patch to the latest phase list, never to the rendered snapshot. */
export async function patchProjectTask(db: Firestore, projectId: string, phaseId: string, taskId: string, patch: Partial<Task>) {
  return runTransaction(db, async tx => {
    const ref = doc(db, 'projects', projectId);
    const snap = await tx.get(ref);
    const fresh = snap.data() as Project | undefined;
    if (!fresh || fresh.status === 'completed') throw new Error('Project is closed or unavailable.');
    const task = (fresh.phases || []).find(ph => ph.id === phaseId)?.tasks?.find(t => t.id === taskId);
    if (!task) throw new Error('Task was removed. Refresh the project.');
    const updatedPhases = (fresh.phases || []).map(phase => phase.id !== phaseId ? phase : {
      ...phase, tasks: (phase.tasks || []).map(t => t.id === taskId ? { ...t, ...patch } : t),
    });
    tx.update(ref, { phases: updatedPhases });
    return { task, updatedPhases };
  });
}
