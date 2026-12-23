'use client';
import { useEffect, useMemo, useState } from 'react';
import { onSharedSnapshot } from '@/lib/shared-snapshot';
import { projectScheduleEntries } from '@/lib/project-schedule';
import type { Project } from '@/lib/types';
import { useAuth } from '@/contexts/auth-context';

/** Shared live project feed; never synthesize work orders or payroll entries. */
export function useProjectSchedule(requestedTechId: string | null) {
  const { firebaseUid, loading: authLoading } = useAuth();
  const techId = firebaseUid === requestedTechId ? requestedTechId : null;
  const [snapshot, setSnapshot] = useState<{ techId: string | null; projects: Project[]; error: boolean }>({ techId: null, projects: [], error: false });
  useEffect(() => {
    if (!techId) return;
    return onSharedSnapshot('projects', snap => {
      setSnapshot({ techId, projects: snap.docs.map(d => ({ ...d.data(), id: d.id } as Project)), error: false });
    }, () => setSnapshot({ techId, projects: [], error: true }));
  }, [techId]);
  const entries = useMemo(() => snapshot.techId === techId ? projectScheduleEntries(snapshot.projects, techId) : [], [snapshot, techId]);
  return { entries, projects: snapshot.techId === techId ? snapshot.projects : [], loading: authLoading || (!!techId && snapshot.techId !== techId), error: snapshot.techId === techId && snapshot.error };
}
